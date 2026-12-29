package tui

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/charmbracelet/x/ansi"
)

func chatFixture() AppState {
	s := composeState()
	s.Chat = ChatState{Enabled: true, Scroll: -1, Binding: ChatBinding{Enabled: true, Actor: "Ada", Org: "Research", Model: "fixture", Cost: "local"}}
	s.Destination = Chat
	s.Width, s.Height = 80, 20
	return s
}

func TestChatClosedGrammar(t *testing.T) {
	for _, cmd := range []string{"/code fix", "/c", "/co", "/a", "/agent", "/sh", "/scram now", "/quit now", "/cite +1", "/cite 0", "/cite 01", "/open", "/retry", "/chat now"} {
		s := typeKeys(chatFixture(), runes(cmd)...)
		s, a := Update(s, KeyEvent{Kind: KeyEnter})
		if s.Chat.Draft != cmd || a.Kind != ActionNone || s.Destination != Chat || s.Chat.Notice == "" {
			t.Errorf("unsafe %s: %+v", cmd, a)
		}
	}
	for _, text := range []string{"fix this bug", "q", "//agent", "never /code"} {
		s, a := Update(typeKeys(chatFixture(), runes(text)...), KeyEvent{Kind: KeyEnter})
		if a.Kind != ActionChatSend || a.PromptText != strings.TrimPrefix(text, "/") || s.Receipt.Text != "" || len(s.History) != 0 {
			t.Errorf("unsafe %s: %+v", text, a)
		}
	}
}

func TestChatSwitchBusyAndModalPriority(t *testing.T) {
	s := chatFixture()
	s.SetupHold = true
	s.PromptBuffer, s.PromptCursor = "Code task", 3
	s, a := Update(typeKeys(s, runes("hello")...), KeyEvent{Kind: KeyEnter})
	if a.Kind != ActionChatSend {
		t.Fatal("setup blocked Chat")
	}
	s, a = Update(typeKeys(s, runes("follow up")...), KeyEvent{Kind: KeyEnter})
	if a.Kind != ActionNone || s.Chat.Draft != "follow up" {
		t.Fatal("queued a busy follow-up")
	}
	s = typeKeys(s, KeyEvent{Kind: KeyCtrl, Rune: 'p'})
	s = typeKeys(s, runes("code")...)
	s, a = Update(s, KeyEvent{Kind: KeyEnter})
	if s.Destination != Code || s.PromptCursor != 3 || !s.SetupHold || a.Kind != ActionNone || s.PromptBuffer != "Code task" {
		t.Fatal("Code state lost")
	}
	s = typeKeys(s, runes("/chat")...)
	s, a = Update(s, KeyEvent{Kind: KeyEnter})
	if s.Destination != Chat || s.Chat.Draft != "follow up" || !s.Chat.Busy || a.Kind != ActionNone {
		t.Fatal("Chat state lost")
	}
	s, a = Update(s, KeyEvent{Kind: KeyCtrlC})
	if a.Kind != ActionChatStop || !s.Chat.Stopping || s.Chat.Draft != "follow up" {
		t.Fatal("stop must preserve a draft")
	}
	s.SessionLabel = "agent"
	s = typeKeys(s, KeyEvent{Kind: KeyF1}, KeyEvent{Kind: KeyF2})
	s, a = Update(s, KeyEvent{Kind: KeyCtrl, Rune: ']'})
	if !s.ScramConfirm || a.Kind != ActionNone {
		t.Fatal("modal bypass")
	}
	s, a = Update(typeKeys(s, KeyEvent{Kind: KeyEsc}), KeyEvent{Kind: KeyCtrl, Rune: ']'})
	if a.Kind != ActionResumeSession {
		t.Fatal("PTY return blocked")
	}
}

func TestChatPasteAndDisplay(t *testing.T) {
	var dec KeyDecoder
	ev := dec.Feed([]byte("\x1b[200~/co"))
	ev = append(ev, dec.Feed([]byte("de\r\n\x1b[201~"))...)
	s := typeKeys(chatFixture(), ev...)
	s, a := Update(s, KeyEvent{Kind: KeyEnter})
	if a.Kind != ActionChatSend || a.PromptText != "/code" || s.Destination != Chat {
		t.Fatal("pasted command escaped Chat")
	}
	s.Chat.Turns[0].Answer = strings.Repeat("界", 200) + "\x1b]52;c;clipboard\x07\x1b[31m\u202e"
	frame := Render(s)
	if strings.ContainsAny(frame, "\x1b\x07\u202e") || strings.Contains(frame, "clipboard") || strings.Count(frame, "\n") > 20 {
		t.Fatalf("unsafe frame %q", frame)
	}
	for _, l := range strings.Split(frame, "\n") {
		if ansi.StringWidth(l) > 80 {
			t.Fatal(l)
		}
	}
	s.Width = 79
	if !strings.Contains(Render(s), "at least 80") {
		t.Fatal("size guard")
	}
}

func TestChatNoNetworkSingleShotAndGate(t *testing.T) {
	t.Setenv("CONTROLROD_CHAT", "")
	cfg := Config{InitialView: "chat", Once: true, Fetcher: func(context.Context) PlantSnapshot { t.Fatal("called telemetry"); return PlantSnapshot{} }}
	var out bytes.Buffer
	if Run(t.Context(), cfg, nil, &out) == nil {
		t.Fatal("disabled view")
	}
	cfg.ChatEnabled = true
	if err := Run(t.Context(), cfg, nil, &out); err != nil || !strings.Contains(out.String(), "read only") {
		t.Fatal(out.String(), err)
	}
}

func testChatClient(t *testing.T, h http.HandlerFunc) *ChatClient {
	t.Helper()
	grant := strings.Repeat("a", 64)
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+grant || r.Header.Get("Sec-Fetch-Site") != "none" {
			t.Error("credential or origin")
		}
		h(w, r)
	}))
	t.Cleanup(ts.Close)
	c := NewChatClient("http://127.0.0.1:7300", grant)
	c.base = ts.URL
	return c
}

func TestChatReconcileStreamStopAndGap(t *testing.T) {
	var starts, stops atomic.Int32
	var key atomic.Value
	release := make(chan struct{})
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	c := testChatClient(t, func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/chat/threads":
			fmt.Fprint(w, `{"id":"th"}`)
		case r.URL.Path == "/chat/threads/th/turns":
			starts.Add(1)
			var msg struct{ RequestKey string }
			json.NewDecoder(r.Body).Decode(&msg)
			key.Store(msg.RequestKey)
			fmt.Fprint(w, `{"turn`)
		case strings.HasPrefix(r.URL.Path, "/chat/threads/th/attempts/"):
			if key.Load() == nil || !strings.HasSuffix(r.URL.Path, key.Load().(string)) {
				t.Error("attempt mismatch")
			}
			fmt.Fprint(w, `{"turnId":"tr"}`)
		case r.URL.Path == "/chat/turns/tr/cancel":
			stops.Add(1)
			fmt.Fprint(w, `{"state":"stopping"}`)
		case r.URL.Path == "/chat/turns/tr":
			fmt.Fprint(w, `{"turnId":"tr","seq":2,"state":"completed","depth":"quick","reason":"Conversation","model":"fixture"}`)
		case r.URL.Path == "/chat/turns/tr/events":
			if r.URL.Query().Get("after") == "0" {
				for _, seq := range []int{1, 1, 3} {
					fmt.Fprintf(w, "data: {\"turnId\":\"tr\",\"seq\":%d,\"kind\":\"delta\",\"text\":\"first\"}\n\n", seq)
				}
			} else {
				select {
				case <-ctx.Done():
					return
				case <-release:
				}
				fmt.Fprint(w, "data: {\"turnId\":\"tr\",\"seq\":2,\"kind\":\"finished\",\"state\":\"completed\"}\n\n")
			}
		default:
			t.Error(r.URL)
		}
	})
	s, a := Update(typeKeys(chatFixture(), runes("question")...), KeyEvent{Kind: KeyEnter})
	out := make(chan chatResult, 1)
	go c.perform(ctx, out, a, s.Chat)
	s, _ = Update(s, KeyEvent{Kind: KeyCtrlC})
	for s.Chat.Busy {
		select {
		case <-ctx.Done():
			t.Fatal("stream stalled")
		case r := <-out:
			c.applyChat(ctx, out, &s.Chat, r)
			if r.op == "event" && r.event.Kind == "delta" {
				if !strings.Contains(Render(s), "first") || !s.Chat.Stopping {
					t.Fatal("no partial before completion")
				}
				close(release)
			}
		}
	}
	if starts.Load() != 1 || stops.Load() != 1 || s.Chat.Turns[0].Answer != "first" || s.Chat.Turns[0].State != "completed" {
		t.Fatal("replayed, double sent or false cancellation")
	}
}

func TestChatRevocationAndRedirect(t *testing.T) {
	c := testChatClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/chat/capabilities" {
			t.Error("followed redirect")
		}
		http.Redirect(w, r, "/no", http.StatusFound)
	})
	out := make(chan chatResult, 1)
	c.check(t.Context(), out)
	if r := <-out; r.err != chatStatus(302) {
		t.Fatal("redirect accepted")
	}
	s := chatFixture()
	s.Chat.Draft = "private"
	c.applyChat(t.Context(), out, &s.Chat, chatResult{op: "capabilities", err: chatStatus(401)})
	if !s.Chat.Revoked || s.Chat.Draft != "" || s.Chat.Binding.ready() {
		t.Fatal("revocation did not purge")
	}
}

func TestChatHistoryScrollAndReader(t *testing.T) {
	s := chatFixture()
	for i := 0; i < 200; i++ {
		s.Chat.Turns = append(s.Chat.Turns, ChatTurn{TurnID: fmt.Sprintf("tr%d", i), Question: fmt.Sprintf("Question %d", i), Answer: "a short reply", State: "completed"})
	}
	if !strings.Contains(Render(s), "Question 199") {
		t.Fatal("tail missing")
	}
	s, _ = Update(s, KeyEvent{Kind: KeyPageUp})
	s.Chat.Busy = true
	before := Render(s)
	s.Chat.Turns[199].Answer += "\n\npartial"
	if Render(s) != before {
		t.Fatal("new token moved pinned scroll position")
	}
	var reader chatReader
	if out := reader.announce(s); !strings.Contains(out, "a short reply") || strings.Contains(out, "partial") {
		t.Fatal(out)
	}
	if out := reader.announce(s); out != "" {
		t.Fatal("repeated paragraph", out)
	}
	s.Chat.Busy = false
	if out := reader.announce(s); !strings.Contains(out, "partial") {
		t.Fatal(out)
	}
}

func TestChatEvidenceAndHoldPreview(t *testing.T) {
	s := chatFixture()
	s.Chat.ThreadID = "th_1"
	s.Chat.Turns = []ChatTurn{{TurnID: "tr_1", Question: "initial", Answer: "response", State: "completed"}}
	enter := KeyEvent{Kind: KeyEnter}
	down := KeyEvent{Kind: KeyDown}
	s = typeKeys(typeKeys(s, runes("/brief")...), enter)
	s = typeKeys(typeKeys(s, runes("Confirm status")...), enter)
	if s.Chat.BriefRevision != 1 || s.Chat.Brief != "Confirm status" {
		t.Fatal("brief edit")
	}
	s, a := Update(typeKeys(s, runes("/hold")...), enter)
	if a.Kind != ActionNone || !strings.Contains(Render(s), "Confirm status") {
		t.Fatal("missing preview")
	}
	s, a = Update(s, enter)
	if a.Kind != ActionNone || s.Chat.Dialog != "" {
		t.Fatal("Enter on cancel saved a hold")
	}
	s = typeKeys(typeKeys(s, runes("/hold")...), enter, down)
	s, a = Update(s, enter)
	if a.Kind != ActionChatProposal || a.Reason != "/hold" {
		t.Fatal("wrong authority")
	}
	s.Chat.Loading = false
	s = typeKeys(typeKeys(s, runes("/sources")...), enter, down, enter, KeyEvent{Kind: KeyPaste, Text: "selected words"}, enter)
	s, a = Update(typeKeys(s, runes("Cite this")...), enter)
	if a.Kind != ActionNone || !strings.Contains(Render(s), "selected words") {
		t.Fatal("missing scope preview")
	}
	s, a = Update(typeKeys(s, down), enter)
	if a.Kind != ActionChatSend || s.Chat.Source != "selected words" || a.PromptText != "Cite this" {
		t.Fatal("missing scoped send")
	}
}

func TestChatNoDispatchOrTaskHistory(t *testing.T) {
	keys := make(chan []byte, 5)
	keys <- []byte("fix this task\r")
	keys <- []byte("\x1b[200~/agent\x1b[201~\r")
	keys <- []byte("\r/quit\r\r")
	close(keys)
	var out bytes.Buffer
	var dispatched atomic.Int32
	cfg := Config{ChatEnabled: true, Demo: true, NoColor: true, Keys: keys, HistoryPath: t.TempDir() + "/history", Dispatcher: func(context.Context, string, string) (DispatchResult, error) {
		dispatched.Add(1)
		return DispatchResult{}, nil
	}}
	if err := Run(t.Context(), cfg, strings.NewReader(""), &out); err != nil {
		t.Fatal(err)
	}
	if dispatched.Load() != 0 || len(loadHistory(cfg.HistoryPath)) != 0 || !strings.Contains(out.String(), "SAMPLE DATA · Offline") || !strings.Contains(out.String(), "You  › /agent") {
		t.Fatal("crossed into Code", out.String())
	}
}

func TestChatRecoverExpiredCursor(t *testing.T) {
	c := testChatClient(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.RequestURI() {
		case "/chat/turns/tr/events?after=0":
			w.WriteHeader(410)
		case "/chat/threads/th":
			fmt.Fprint(w, `{"id":"th","turns":[{"turnId":"tr","question":"q","answer":"saved","seq":4,"state":"running"}]}`)
		case "/chat/turns/tr/events?after=4":
			fmt.Fprint(w, "data: {\"turnId\":\"tr\",\"seq\":5,\"kind\":\"finished\",\"state\":\"cancelled\"}\n\n")
		default:
			t.Error(r.URL)
		}
	})
	s := chatFixture()
	s.Chat.ThreadID = "th"
	s.Chat.Busy = true
	s.Chat.Turns = []ChatTurn{{TurnID: "tr"}}
	out := make(chan chatResult, 8)
	c.follow(t.Context(), out, s.Chat.Binding, "th", s.Chat.Turns[0])
	for len(out) > 0 {
		c.applyChat(t.Context(), out, &s.Chat, <-out)
	}
	if s.Chat.Busy || s.Chat.Turns[0].Answer != "saved" || s.Chat.Turns[0].State != "cancelled" {
		t.Fatal("missing recovered snapshot")
	}
}

func TestChatPairMasked(t *testing.T) {
	s := chatFixture()
	s.Chat.Binding = ChatBinding{}
	s = typeKeys(typeKeys(s, runes("/pair")...), KeyEvent{Kind: KeyEnter})
	grant := strings.Repeat("ab", 32)
	s = typeKeys(s, KeyEvent{Kind: KeyPaste, Text: grant})
	if frame := Render(s); strings.Contains(frame, grant) || !strings.Contains(frame, "Pair terminal") {
		t.Fatal("grant leaked or dialog absent")
	}
	s, a := Update(s, KeyEvent{Kind: KeyEnter})
	if a.Kind != ActionChatPair || a.deviceGrant != grant || s.Chat.pairCode != "" || s.Chat.Draft != "" || len(s.History) != 0 {
		t.Fatal("pairing failed")
	}
}

func TestChatOnlyExplicitAncestors(t *testing.T) {
	turns := []ChatTurn{{TurnID: "a"}, {TurnID: "b", ParentTurnID: "a"}, {TurnID: "c", ParentTurnID: "a"}}
	path := chatPath(turns, "c")
	if len(path) != 2 || path[0].TurnID != "a" || path[1].TurnID != "c" {
		t.Fatal("sibling included")
	}
	s := chatFixture()
	s.Chat.Turns = append(turns, ChatTurn{State: "unconfirmed"})
	s, _ = sendChat(s, "followup")
	if s.Chat.Turns[4].ParentTurnID != "c" {
		t.Fatal("empty parent after uncertain delivery")
	}
	s.Chat.Draft = "keep"
	snap := s.Snapshot
	snap.SignedOut = true
	if ApplySnapshot(s, snap).Chat.Draft != "keep" {
		t.Fatal("CLI identity revoked separate pairing")
	}
}
