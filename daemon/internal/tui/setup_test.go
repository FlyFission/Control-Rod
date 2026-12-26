package tui

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestFetchSetupConfirmedHTTP(t *testing.T) {
	answer := `{"confirmed":false,"seats":[],"check_in":"start-and-merge","writing":"focus"}`
	status := http.StatusOK
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/setup" || r.Header.Get("Authorization") != "Bearer tok" {
			http.Error(w, "bad request", http.StatusNotFound)
			return
		}
		w.WriteHeader(status)
		_, _ = w.Write([]byte(answer))
	}))
	defer srv.Close()
	read := func() (bool, error) { return FetchSetupConfirmed(context.Background(), srv.Client(), srv.URL, "tok") }

	if got, err := read(); err != nil || got {
		t.Fatalf("unconfirmed setup: got %v, %v", got, err)
	}
	answer = `{"confirmed":true,"confirmed_at":"2026-12-23T21:20:00.000Z","seats":[]}`
	if got, err := read(); err != nil || !got {
		t.Fatalf("confirmed setup: got %v, %v", got, err)
	}
	// An answer that does not say is an error, never "not confirmed": a failed read holds nothing.
	answer = `{}`
	if _, err := read(); err == nil {
		t.Fatal("an answer with no word on setup must be an error")
	}
	status, answer = http.StatusUnauthorized, `{"code":"signed-out"}`
	if _, err := read(); err == nil {
		t.Fatal("a refused read must be an error")
	}
}

func TestSignInLinkHTTP(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/auth/cli/sign-in-link" || r.Header.Get("Authorization") != "Bearer tok" {
			http.Error(w, "bad request", http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"url":"http://localhost:7300/#signin=abc","expires_in_seconds":120}`))
	}))
	defer srv.Close()
	got, err := SignInLink(context.Background(), srv.Client(), srv.URL, "tok")
	if err != nil || got != "http://localhost:7300/#signin=abc" {
		t.Fatalf("got %q, %v", got, err)
	}
	if _, err := SignInLink(context.Background(), srv.Client(), srv.URL, "wrong"); err == nil {
		t.Fatal("a refused request must be an error")
	}
}

// Until setup is confirmed the box takes every key: a task cannot be typed or sent behind it.
func TestSetupHoldTakesTheKeys(t *testing.T) {
	st := ApplySetup(composeState(), false)
	if !st.SetupHold {
		t.Fatal("unconfirmed setup must hold the room")
	}
	st.Width = 120
	out := StripANSI(Render(st))
	for _, want := range []string{"SET UP CONTROL ROD FIRST", "has a second agent check the work", "Enter opens Setup in the app", "s skips for now"} {
		if !strings.Contains(out, want) {
			t.Fatalf("the box must say %q:\n%s", want, out)
		}
	}
	st = typeKeys(st, runes("fix it")...)
	if st.PromptBuffer != "" {
		t.Fatalf("nothing may be typed behind the box, got %q", st.PromptBuffer)
	}
	st, act := Update(st, KeyEvent{Kind: KeyEnter})
	if act.Kind != ActionOpenSetup || !st.SetupHold {
		t.Fatalf("Enter opens Setup and the box stays, got %v hold=%v", act.Kind, st.SetupHold)
	}
	if _, act = Update(st, KeyEvent{Kind: KeyRune, Rune: 'q'}); act.Kind != ActionQuit {
		t.Fatalf("q leaves, got %v", act.Kind)
	}

	// Confirmed in the app: the box goes and the task line is back.
	done := ApplySetup(st, true)
	if done.SetupHold || !strings.Contains(done.StatusToast, "Setup is confirmed") {
		t.Fatalf("confirmed setup must lift the box and say so, got hold=%v toast=%q", done.SetupHold, done.StatusToast)
	}
	done = typeKeys(done, runes("fix it")...)
	if _, act = Update(done, KeyEvent{Kind: KeyEnter}); act.Kind != ActionDispatchPrompt {
		t.Fatalf("a task is sent once setup is confirmed, got %v", act.Kind)
	}

	// Skipped: the box goes for this session and does not come back on the next reading.
	skipped, act := Update(st, KeyEvent{Kind: KeyRune, Rune: 's'})
	if act.Kind != ActionNone || skipped.SetupHold || !skipped.SetupSkipped {
		t.Fatalf("s skips, got %v hold=%v skipped=%v", act.Kind, skipped.SetupHold, skipped.SetupSkipped)
	}
	if again := ApplySetup(skipped, false); again.SetupHold {
		t.Fatal("a skipped box must not come back in the same session")
	}
}

// The box names where tasks will go, or says there is nowhere yet.
func TestSetupBoxSaysWhereTasksGo(t *testing.T) {
	st := ApplySetup(ApplyRepoPick(composeState(), RepoPick{Path: "/repos/alpha", Name: "alpha"}), false)
	st.Width = 120
	if out := StripANSI(Render(st)); !strings.Contains(out, "Tasks you type here will go to alpha.") {
		t.Fatalf("the box must name the repository:\n%s", out)
	}
	st = ApplySetup(ApplyRepoPick(composeState(), RepoPick{Note: "No repository to put a task in yet: add a Repo folder in Setup, in the app"}), false)
	st.Width = 120
	if out := StripANSI(Render(st)); !strings.Contains(out, "No repository to put a task in yet") {
		t.Fatalf("the box must say there is no repository:\n%s", out)
	}
}

// The running room: held while setup is unconfirmed, a task typed then is not sent, and the box
// lifts by itself once the app says setup is confirmed.
func TestRoomHoldsUntilSetupIsConfirmed(t *testing.T) {
	keys := make(chan []byte, 8)
	var out bytes.Buffer
	done := make(chan error, 1)
	var confirmed atomic.Bool
	asked := make(chan struct{}, 64)
	sent := make(chan string, 2)
	opened := make(chan string, 2)
	go func() {
		done <- Run(context.Background(), Config{
			NoColor: true, Width: 120, RefreshInterval: 20 * time.Millisecond, Now: fixedTime, Keys: keys,
			DefaultRepo: "/repos/acme",
			SetupLink:   func(context.Context) (string, error) { return "http://localhost:7300/#signin=abc", nil },
			OpenURL:     func(url string) error { opened <- url; return nil },
			Fetcher:     func(context.Context) PlantSnapshot { return DemoSnapshot(fixedTime()) },
			Setup: func(context.Context) (bool, error) {
				select {
				case asked <- struct{}{}:
				default:
				}
				return confirmed.Load(), nil
			},
			Dispatcher: func(_ context.Context, _, text string) (DispatchResult, error) {
				sent <- text
				return DispatchResult{CardID: "cap_1"}, nil
			},
		}, strings.NewReader(""), &out)
	}()
	<-asked
	time.Sleep(150 * time.Millisecond) // the first answer reaches the room
	keys <- []byte("edit a file\r")    // none of these letters is a key of the box; Enter opens Setup
	select {
	case url := <-opened:
		if url != "http://localhost:7300/#signin=abc" {
			t.Fatalf("Enter must open the signed-in link, got %q", url)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Enter on the box never opened Setup")
	}
	select {
	case text := <-sent:
		t.Fatalf("a task was sent behind the setup box: %q", text)
	default:
	}
	confirmed.Store(true)
	time.Sleep(300 * time.Millisecond) // the next reading lifts the box
	keys <- []byte("first real task\r")
	select {
	case text := <-sent:
		if text != "first real task" {
			t.Fatalf("got %q", text)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the task was never sent after setup was confirmed")
	}
	// /quit is the prompt's own way out. A lone Esc waits out a 40 ms quiet gap before it
	// becomes KeyEsc; on a starved runner that flush lost the race with the next chunk, the
	// decoder read "\x1bq" as Alt+q, the quit key never arrived and the room never ended.
	keys <- []byte("/quit\r")
	keys <- []byte("\r")
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), "SET UP CONTROL ROD FIRST") {
		t.Fatal("the setup box was never drawn")
	}
	if strings.Contains(out.String(), "signin=abc") {
		t.Fatal("the sign-in link's code must never be drawn")
	}
}

// An app that cannot say whether setup is confirmed holds nothing.
func TestRoomIsNotHeldWhenSetupCannotBeRead(t *testing.T) {
	keys := make(chan []byte, 4)
	var out bytes.Buffer
	done := make(chan error, 1)
	sent := make(chan string, 1)
	go func() {
		done <- Run(context.Background(), Config{
			NoColor: true, Width: 120, RefreshInterval: time.Hour, Now: fixedTime, Keys: keys,
			DefaultRepo: "/repos/acme",
			Fetcher:     func(context.Context) PlantSnapshot { return DemoSnapshot(fixedTime()) },
			Setup:       func(context.Context) (bool, error) { return false, errors.New("the app is not answering") },
			Dispatcher: func(_ context.Context, _, text string) (DispatchResult, error) {
				sent <- text
				return DispatchResult{CardID: "cap_1"}, nil
			},
		}, strings.NewReader(""), &out)
	}()
	time.Sleep(150 * time.Millisecond)
	keys <- []byte("fix the login typo\r")
	select {
	case <-sent:
	case <-time.After(5 * time.Second):
		t.Fatal("the task was never sent")
	}
	// /quit, not Esc then q: the lone-Esc quiet gap lost the race on a starved runner (see above).
	keys <- []byte("/quit\r")
	keys <- []byte("\r")
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if strings.Contains(out.String(), "SET UP CONTROL ROD FIRST") {
		t.Fatal("a failed read must not hold the room")
	}
}
