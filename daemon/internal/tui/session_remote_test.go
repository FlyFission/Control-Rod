package tui

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/coder/websocket"
)

func waitScreen(t *testing.T, s *Session, want string) {
	t.Helper()
	deadline := time.After(5 * time.Second)
	for {
		lines, _, _, _ := s.screen()
		if strings.Contains(StripANSI(strings.Join(lines, "\n")), want) {
			return
		}
		select {
		case <-s.Changed():
		case <-time.After(50 * time.Millisecond):
		case <-deadline:
			t.Fatalf("never showed %q:\n%s", want, strings.Join(lines, "\n"))
		}
	}
}

// A fake of the app's card shell routes: the open, and the room's socket.
func fakeCardShellServer(t *testing.T, got *[]string, mu *sync.Mutex) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/packages/HIDDEN/terminal":
			w.WriteHeader(http.StatusConflict)
			_, _ = w.Write([]byte(`{"error":"agent-config","message":"This folder has agent settings git hides. Open it in the app first."}`))
		case r.Method == http.MethodPost && r.URL.Path == "/packages/P-1/terminal":
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{"id":"T1","package_id":"P-1"}`))
		case r.URL.Path == "/terminals/T1/room-socket":
			c, err := websocket.Accept(w, r, nil)
			if err != nil {
				return
			}
			ctx := context.Background()
			_ = c.Write(ctx, websocket.MessageBinary, []byte("card$ \x1b[6n"))
			_ = c.Write(ctx, websocket.MessageText, []byte(`{"note":"Typing moved to the terminal room. Type here to take it back."}`))
			for {
				_, data, err := c.Read(ctx)
				if err != nil {
					return
				}
				mu.Lock()
				*got = append(*got, string(data))
				mu.Unlock()
				if strings.Contains(string(data), "exit") {
					_ = c.Write(ctx, websocket.MessageText, []byte(`{"exit":0}`))
					_ = c.Close(websocket.StatusNormalClosure, "ended")
					return
				}
			}
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
}

func TestCardShellJoinsTheAppsShell(t *testing.T) {
	var got []string
	var mu sync.Mutex
	srv := fakeCardShellServer(t, &got, &mu)
	defer srv.Close()
	s, err := OpenCardShell(context.Background(), srv.URL, "tok", "P-1", "Fix the login", 80, 23)
	if err != nil {
		t.Fatal(err)
	}
	if s.Label() != "card shell of Fix the login" || !s.Keeps {
		t.Fatalf("label %q", s.Label())
	}
	waitScreen(t, s, "card$")
	// The note is its own frame, so it can land just after the shell's text.
	for until := time.Now().Add(3 * time.Second); !strings.Contains(s.Note(), "Typing moved"); {
		if time.Now().After(until) {
			t.Fatalf("the note shows: %q", s.Note())
		}
		time.Sleep(10 * time.Millisecond)
	}
	if l := FramedTopLine(s, Attention{}, 120); !strings.Contains(l, "Typing moved") {
		t.Fatalf("on the top line: %q", l)
	}
	s.Type([]byte("ls\r"))
	s.Resize(90, 30)
	deadline := time.Now().Add(3 * time.Second)
	for {
		mu.Lock()
		all := strings.Join(got, "|")
		mu.Unlock()
		if strings.Contains(all, `{"r":[80,23]}`) && strings.Contains(all, `{"i":"ls\r"}`) && strings.Contains(all, `{"r":[90,30]}`) &&
			strings.Contains(all, `{"a":"\u001b[1;7R"}`) && !strings.Contains(all, `{"i":"\u001b[`) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("sent: %s", all)
		}
		time.Sleep(20 * time.Millisecond)
	}
	s.Type([]byte("exit\r"))
	select {
	case <-s.Done():
	case <-time.After(3 * time.Second):
		t.Fatal("the shell's end ends the session")
	}
	s.End()
}

func TestCardShellRefusalIsSaid(t *testing.T) {
	var got []string
	var mu sync.Mutex
	srv := fakeCardShellServer(t, &got, &mu)
	defer srv.Close()
	if _, err := OpenCardShell(context.Background(), srv.URL, "tok", "HIDDEN", "x", 80, 23); err == nil || !strings.Contains(err.Error(), "Open it in the app first") {
		t.Fatalf("the app's words come back: %v", err)
	}
	if _, err := OpenCardShell(context.Background(), srv.URL, "", "P-1", "x", 80, 23); err == nil {
		t.Fatal("no sign-in, no shell")
	}
}

// Leaving the room lets go of the socket and nothing more.
func TestCardShellEndOnlyLetsGo(t *testing.T) {
	var got []string
	var mu sync.Mutex
	srv := fakeCardShellServer(t, &got, &mu)
	defer srv.Close()
	s, err := OpenCardShell(context.Background(), srv.URL, "tok", "P-1", "x", 80, 23)
	if err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	s.End()
	if time.Since(start) > 2500*time.Millisecond {
		t.Fatal("letting go is quick")
	}
	mu.Lock()
	defer mu.Unlock()
	for _, m := range got {
		var v map[string]any
		_ = json.Unmarshal([]byte(m), &v)
		if s, ok := v["i"].(string); ok && strings.Contains(s, "exit") {
			t.Fatal("the room never types exit into a card's shell")
		}
	}
}

func TestRoomOffersTheCardShell(t *testing.T) {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.Width, st.Height, st.PromptMode = 120, 40, false
	st, act := Update(st, KeyEvent{Kind: KeyRune, Rune: 't'})
	if act.Kind != ActionCardShell || act.PackageID == "" || act.PromptText == "" {
		t.Fatalf("t opens the picked card's shell: %+v", act)
	}
	st.SessionLabel, st.SessionKeeps = "card shell of x", true
	st.QuitConfirm = true
	if out := Render(st); !strings.Contains(out, "The card shell of x keeps running in the app") {
		t.Fatalf("quitting leaves it running:\n%s", out)
	}
}

// A long paste goes in parts the server takes, never cut inside a character.
func TestSplitTextKeepsCharactersWhole(t *testing.T) {
	text := []byte(strings.Repeat("ab✓", 30000))
	parts := splitText(text, maxSocketText)
	var joined []byte
	for _, p := range parts {
		if len(p) > maxSocketText || !utf8.Valid(p) {
			t.Fatalf("part of %d bytes, valid %v", len(p), utf8.Valid(p))
		}
		joined = append(joined, p...)
	}
	if string(joined) != string(text) || len(parts) < 3 {
		t.Fatalf("%d parts", len(parts))
	}
}

// A character cut across two reads of a paste arrives whole.
func TestSocketWriterKeepsCharactersAcrossWrites(t *testing.T) {
	whole, rest := completeRunes([]byte("ab\xe2\x9c"))
	if string(whole) != "ab" || string(rest) != "\xe2\x9c" {
		t.Fatalf("%q %q", whole, rest)
	}
	whole, rest = completeRunes(append(rest, []byte("\x93c")...))
	if string(whole) != "✓c" || rest != nil {
		t.Fatalf("%q %q", whole, rest)
	}
	if whole, rest := completeRunes([]byte("plain")); string(whole) != "plain" || rest != nil {
		t.Fatal("plain text passes")
	}
}
