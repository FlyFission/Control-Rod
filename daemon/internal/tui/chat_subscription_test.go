package tui

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

const availableSubscriptions = `{"enabled":true,"actor":"Ada","org":"Research","model":"codex","challenger":"claude","challenge":true,"cost":"subscription","providers":["codex","claude","opencode-go/fixture"]}`

func subscriptionState(t *testing.T) AppState {
	t.Helper()
	s := chatFixture()
	s.Chat.ThreadID = "th"
	s.Chat.Binding = ChatBinding{}
	if err := json.Unmarshal([]byte(availableSubscriptions), &s.Chat.Binding); err != nil {
		t.Fatal(err)
	}
	return s
}

func postedChat(t *testing.T, s AppState, a Action) map[string]any {
	t.Helper()
	if a.Kind != ActionChatSend {
		t.Fatalf("missing send: %s", Render(s))
	}
	var body map[string]any
	client := testChatClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.URL.Path != "/chat/threads/th/turns" {
			t.Error("unexpected request")
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		io.WriteString(w, `{"turnId":"tr"}`)
	})
	results := make(chan chatResult, 1)
	client.perform(t.Context(), results, a, s.Chat.requestCopy())
	if r := <-results; r.err != nil {
		t.Fatal(r.err)
	}
	if _, ok := body["seat"]; ok {
		t.Fatal("local seat leaked")
	}
	return body
}

func TestChatSubscriptionConsent(t *testing.T) {
	enter, down := KeyEvent{Kind: KeyEnter}, KeyEvent{Kind: KeyDown}
	s := typeKeys(subscriptionState(t), runes("sample question")...)
	s, a := Update(s, enter)
	if a.Kind != ActionNone {
		t.Fatal("sent without consent")
	}
	for _, want := range []string{"ChatGPT plan (codex)", "sample question", "quota", "charges", "public", "6", "same provider", "Cancel"} {
		if !strings.Contains(Render(s), want) {
			t.Fatalf("missing %q in %s", want, Render(s))
		}
	}
	s, a = Update(s, enter)
	if a.Kind != ActionNone || s.Chat.Draft != "sample question" || s.Chat.Dialog != "" {
		t.Fatal("default must cancel")
	}
	s = chooseChatControl(t, s, focusModel)
	s = typeKeys(s, down, down, enter, enter)
	if !strings.Contains(s.Chat.Info, "opencode-go/fixture") {
		t.Fatal("wrong recipient")
	}
	s, a = Update(typeKeys(s, down), enter)
	body := postedChat(t, s, a)
	if string(mustEncodeSource(t, body["destinations"])) != `["opencode-go/fixture"]` || body["question"] != "sample question" || len(body) != 5 {
		t.Fatal("unexpected message scope")
	}
	s.Chat = declineChat(t, s)
	s, a = Update(s, enter)
	if a.Kind != ActionNone || !strings.Contains(s.Chat.Info, "opencode-go/fixture") {
		t.Fatal("declined send changed provider or bypassed consent")
	}
}

func TestChatSubscriptionCouncil(t *testing.T) {
	enter, down := KeyEvent{Kind: KeyEnter}, KeyEvent{Kind: KeyDown}
	s := typeKeys(subscriptionState(t), runes("panel question")...)
	s.Chat.Source = "panel selection"
	s = typeKeys(chooseChatControl(t, s, focusDepth), down, down, down, down, enter)
	if !strings.Contains(Render(s), "opencode-go/fixture") || !strings.Contains(Render(s), "Use Council") {
		t.Fatal("no seat selection")
	}
	// Remove the first seat and add it again in last position.
	s = typeKeys(s, enter, down, down, enter, KeyEvent{Kind: KeyUp}, KeyEvent{Kind: KeyUp}, enter, down, down, down, enter)
	if s.Chat.Depth != "Council" || s.Chat.Draft != "panel question" || s.Chat.Busy {
		t.Fatal("selection sent or lost draft")
	}
	s, a := Update(s, enter)
	if a.Kind != ActionNone || !strings.Contains(s.Chat.Info, "claude, opencode-go/fixture, ChatGPT plan (codex)") || !strings.Contains(s.Chat.Info, "No history") || !strings.Contains(s.Chat.Info, "panel selection") {
		t.Fatalf("unsafe panel preview: %s", Render(s))
	}
	s, a = Update(typeKeys(s, down), enter)
	body := postedChat(t, s, a)
	if string(mustEncodeSource(t, body["destinations"])) != `["claude","opencode-go/fixture","codex"]` || body["depth"] != "council" || body["sources"] == nil {
		t.Fatal("panel changed")
	}
	if s.Chat.Depth != "" || !strings.Contains(Render(s), "Subscription · ChatGPT plan (codex)") {
		t.Fatal("panel persisted after sending")
	}
}

func TestChatSubscriptionSecondOpinion(t *testing.T) {
	enter, down := KeyEvent{Kind: KeyEnter}, KeyEvent{Kind: KeyDown}
	s := typeKeys(subscriptionState(t), runes("private draft")...)
	s.Chat.Source, s.Chat.Table = "private table", true
	s.Chat.Turns = []ChatTurn{{TurnID: "orig", Question: "sample question", Model: "opencode-go/fixture", Destinations: []string{"opencode-go/fixture"}, Depth: "grounded", Citations: []ChatCitation{pinnedPassage(t)}, State: "completed", Answer: "previous answer"}}
	s = chooseChatControl(t, s, focusOpinion)
	if len(s.Chat.Options) != 2 || strings.Contains(strings.Join(s.Chat.Options, ", "), "opencode-go/fixture") {
		t.Fatal("missing distinct providers")
	}
	s, a := Update(typeKeys(s, down), enter)
	if a.Kind != ActionNone || !strings.Contains(s.Chat.Info, "claude") || !strings.Contains(s.Chat.Info, "No history") || !strings.Contains(s.Chat.Info, s.Chat.Turns[0].Citations[0].Quote) || strings.Contains(s.Chat.Info, "private") || strings.Contains(s.Chat.Info, "previous answer") {
		t.Fatalf("wrong opinion preview: %s", Render(s))
	}
	s, a = Update(typeKeys(s, down), enter)
	body := postedChat(t, s, a)
	if body["challengeOf"] != "orig" || body["question"] != "sample question" || string(mustEncodeSource(t, body["destinations"])) != `["claude"]` || body["sources"] != nil || s.Chat.Draft != "private draft" || s.Chat.Source != "private table" {
		t.Fatal("leaked draft or missed challenge")
	}
	s.Chat = declineChat(t, s)
	s.Chat.Turns[0].Destinations = nil
	s = chooseChatControl(t, s, focusOpinion)
	if len(s.Chat.Options) != 0 {
		t.Fatal("challenged local answer across providers")
	}
}

func TestChatSubscriptionComparison(t *testing.T) {
	body := strings.NewReplacer(`"model":"fixture"`, `"model":"codex","destinations":["codex"]`, `"model":"other-local"`, `"model":"claude","destinations":["claude"]`).Replace(quickPair)
	s := chooseChatControl(t, reopenComparison(t, body, KeyEsc), focusOpinion)
	if strings.Contains(s.Chat.Info, "shared local runtime") || !strings.Contains(s.Chat.Info, "codex") || !strings.Contains(s.Chat.Info, "claude") || !strings.Contains(s.Chat.Info, "providers") {
		t.Fatal("wrong saved route")
	}
}

func TestChatSubscriptionSafety(t *testing.T) {
	enter, down := KeyEvent{Kind: KeyEnter}, KeyEvent{Kind: KeyDown}
	t.Run("table stays local", func(t *testing.T) {
		s := typeKeys(subscriptionState(t), runes("sample")...)
		s.Chat.Table, s.Chat.Source = true, "name\tamount\nsample\t5"
		s, a := Update(s, enter)
		if a.Kind != ActionNone || !strings.Contains(Render(s), "TSV lookup · no model") || strings.Contains(Render(s), "Subscription") {
			t.Fatal("incorrect TSV review")
		}
		s, a = Update(typeKeys(s, down), enter)
		body := postedChat(t, s, a)
		if _, exists := body["destinations"]; exists || !strings.Contains(string(mustEncodeSource(t, body["sources"])), ".tsv") {
			t.Fatal("table left local route")
		}
	})
	t.Run("unsupported capabilities", func(t *testing.T) {
		for _, ids := range [][]string{nil, {"codex", "claude", "unknown"}, {"codex", "codex"}, {"codex", "claude", "opencode-go/a", "opencode-go/b"}, {"codex", "claude", "opencode-go/../unsafe"}, {"opencode-go/fixture", "claude"}, {"codex", "claude", "agy"}} {
			s := subscriptionState(t)
			s.Chat.Binding.Providers = ids
			s, a := Update(typeKeys(s, runes("draft")...), enter)
			if a.Kind != ActionNone || s.Chat.Dialog != "" || s.Chat.Draft != "draft" || !strings.Contains(Render(s), "Send disabled") {
				t.Error("unsupported config enabled")
			}
		}
	})
	t.Run("capability rotation revokes an open review", func(t *testing.T) {
		s := typeKeys(subscriptionState(t), runes("draft")...)
		s = typeKeys(s, enter, down)
		other := subscriptionState(t).Chat.Binding
		other.Providers[2] = "opencode-go/replacement"
		(&ChatClient{}).applyChat(t.Context(), nil, &s.Chat, chatResult{op: "capabilities", binding: other})
		s, a := Update(s, enter)
		if a.Kind != ActionNone || !s.Chat.Revoked || s.Chat.Draft != "" || s.Chat.Dialog != "" {
			t.Fatal("stale review remained usable")
		}
	})
	t.Run("provider attribution and stop", func(t *testing.T) {
		s := typeKeys(subscriptionState(t), runes("draft")...)
		s = typeKeys(chooseChatControl(t, s, focusModel), down, enter, enter, down)
		s, a := Update(s, enter)
		if a.Kind != ActionChatSend || !strings.Contains(Render(s), "Subscription · claude") {
			t.Fatal("actual recipient hidden during send")
		}
		s, a = Update(s, KeyEvent{Kind: KeyCtrlC})
		if a.Kind != ActionChatStop || !s.Chat.Stopping {
			t.Fatal("stop unavailable")
		}
	})
}

func TestChatSubscriptionHistoryPreview(t *testing.T) {
	s := subscriptionState(t)
	parent := ""
	for _, id := range []string{"a", "b", "c", "d", "e", "f", "g", "h"} {
		s.Chat.Turns = append(s.Chat.Turns, ChatTurn{ParentTurnID: parent, TurnID: id, Model: "codex", Destinations: []string{"codex"}, State: "completed", Question: "ask-" + id, Answer: "answer-" + id, Depth: "quick"})
		parent = id
	}
	s.Chat.Fork, s.Chat.ForkParent = true, "g"
	s = typeKeys(s, runes("next")...)
	reviewed, _ := Update(s, KeyEvent{Kind: KeyEnter})
	if !strings.Contains(reviewed.Chat.Info, "answer-b") || !strings.Contains(reviewed.Chat.Info, "ask-g") || strings.Contains(reviewed.Chat.Info, "answer-a") || strings.Contains(reviewed.Chat.Info, "ask-h") {
		t.Fatal("wrong parent or history limit")
	}
	s.Chat.Turns[5].Destinations = nil
	reviewed, _ = Update(s, KeyEvent{Kind: KeyEnter})
	if strings.Contains(reviewed.Chat.Info, "answer-f") || strings.Contains(reviewed.Chat.Info, "answer-e") || !strings.Contains(reviewed.Chat.Info, "answer-g") {
		t.Fatal("crossed local boundary")
	}
}

func TestChatSubscriptionUnresolvedHistory(t *testing.T) {
	for _, problem := range []string{"lost stream", "pending parent", "missing ancestor", "missing fork parent", "unknown depth"} {
		t.Run(problem, func(t *testing.T) {
			s := subscriptionState(t)
			s.Chat.Turns = []ChatTurn{{TurnID: "tr", Model: "codex", Destinations: []string{"codex"}, Depth: "quick", State: "completed", Question: "earlier", Answer: "partial"}}
			switch problem {
			case "lost stream":
				s.Chat.Busy = true
				s.Chat.Turns[0].State = "running"
				(&ChatClient{}).applyChat(t.Context(), nil, &s.Chat, chatResult{op: "lost", turn: "tr", thread: "th", binding: s.Chat.Binding, err: io.ErrUnexpectedEOF})
				if s.Chat.Busy {
					t.Fatal("lost event ignored")
				}
			case "pending parent":
				s.Chat.Turns[0].State = "pending"
			case "missing ancestor":
				s.Chat.Turns[0].ParentTurnID = "missing"
			case "missing fork parent":
				s.Chat.Fork, s.Chat.ForkParent = true, "missing"
			case "unknown depth":
				s.Chat.Turns[0].Depth = ""
			}
			s, a := Update(typeKeys(s, runes("follow up")...), KeyEvent{Kind: KeyEnter})
			if a.Kind != ActionNone || len(s.Chat.Options) > 0 || !strings.Contains(Render(s), "/refresh") || s.Chat.Draft != "follow up" {
				t.Fatal("offered consent for unresolved history")
			}
		})
	}
}

func TestChatSubscriptionUnmatchedSource(t *testing.T) {
	s := subscriptionState(t)
	s.Chat.Turns = []ChatTurn{{TurnID: "tr", Model: "codex", Destinations: []string{"codex"}, Depth: "auto", State: "completed", Question: "sample", Answer: "No match", Seq: 2}}
	saved := s.Chat.Turns[0]
	saved.Model, saved.Destinations, saved.Depth, saved.Reason = "Source check", nil, "grounded", "No matching passages. No model call."
	(&ChatClient{}).applyChat(t.Context(), nil, &s.Chat, chatResult{op: "route", turn: "tr", thread: "th", binding: s.Chat.Binding, turns: []ChatTurn{saved}})
	s, a := Update(typeKeys(s, runes("/why")...), KeyEvent{Kind: KeyEnter})
	if a.Kind != ActionNone || !strings.Contains(s.Chat.Info, "No model call") || strings.Contains(s.Chat.Info, "Last turn · auto") {
		t.Fatal("wrongly attributed a local check to an external provider")
	}
}
