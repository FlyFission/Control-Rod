package tui

import (
	"io"
	"net/http"
	"strings"
	"testing"
)

func declineChat(t *testing.T, s AppState) ChatState {
	t.Helper()
	(&ChatClient{}).applyChat(t.Context(), nil, &s.Chat, chatResult{binding: s.Chat.Binding, op: "accepted", err: chatStatus(409)})
	return s.Chat
}

func TestChatDeclinedTurnRestoresScope(t *testing.T) {
	s := twoModelState()
	s.Chat.Turns = []ChatTurn{{TurnID: "first", State: "completed"}, {TurnID: "second", ParentTurnID: "first", State: "completed"}}
	s.Chat.Fork, s.Chat.ForkParent = true, "first"
	s.Chat.Depth, s.Chat.Source, s.Chat.UseChallenger = "Research", "pinned", true
	s, _ = sendChat(s, "/code")
	c := declineChat(t, s)
	if c.Busy || c.Draft != "//code" || c.Source != "pinned" || !c.Fork || c.ForkParent != "first" || !c.UseChallenger || c.Depth != "Research" || len(c.Turns) != 2 {
		t.Fatal("rejection lost retry scope or exposed a command")
	}
	s.Chat = c
	s, a := sendChat(s, "/code")
	if a.Reason != "research" || !s.Chat.Turns[2].useChallenger || s.Chat.Turns[2].ParentTurnID != "first" {
		t.Fatal("retry changed branch or seat")
	}
	s.Chat.Draft = "new draft"
	c = declineChat(t, s)
	if c.Source != "" || c.Draft != "new draft" {
		t.Fatal("carried refused source to new draft")
	}
	s.Chat.Draft, s.Chat.Depth, s.Chat.Source = "new draft", "Grounded", "other selection"
	c = declineChat(t, s)
	if c.Draft != "new draft" || c.Depth != "Grounded" || c.UseChallenger || c.Fork || c.Source != "other selection" {
		t.Fatal("changed the new draft")
	}
}

func TestChatDeclinedChallengeDoesNotBecomeSoloDraft(t *testing.T) {
	s := twoModelState()
	s.Chat.Turns = []ChatTurn{{TurnID: "first", Question: "prior question", State: "completed", Depth: "quick", Model: "fixture"}}
	s.Chat.Depth, s.Chat.Source, s.Chat.UseChallenger = "Grounded", "unrelated", true
	s = chooseChatControl(t, s, focusOpinion)
	s, a := Update(typeKeys(s, KeyEvent{Kind: KeyDown}), KeyEvent{Kind: KeyEnter})
	if a.Kind != ActionChatSend || a.Reason != "auto" {
		t.Fatal("challenge not sent independently")
	}
	c := declineChat(t, s)
	if c.Draft != "" || c.Source != "unrelated" || c.Depth != "Grounded" || !c.UseChallenger || c.Busy || len(c.Turns) != 1 || c.ChallengeOf != "" {
		t.Fatal("a rejected second opinion changed the normal draft")
	}
}

func TestChatResolvedRouteAfterAuto(t *testing.T) {
	c := testChatClient(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.RequestURI() {
		case "/chat/turns/tr/events?after=0":
			io.WriteString(w, "data: {\"turnId\":\"tr\",\"seq\":1,\"kind\":\"finished\",\"state\":\"completed\"}\n\n")
		case "/chat/turns/tr":
			io.WriteString(w, `{"turnId":"tr","seq":1,"state":"completed","depth":"grounded","reason":"Selected passages","model":"fixture"}`)
		default:
			t.Error(r.URL)
		}
	})
	s := twoModelState()
	s.Chat.Busy = true
	s.Chat.Turns = []ChatTurn{{TurnID: "tr", Model: "fixture", Depth: "auto", State: "running", Answer: "No match"}}
	out := make(chan chatResult, 4)
	c.follow(t.Context(), out, s.Chat.Binding, "th", s.Chat.Turns[0])
	c.applyChat(t.Context(), out, &s.Chat, <-out)
	if s.Chat.Busy || s.Chat.secondOpinionUnavailable() == "" {
		t.Fatal("challenged unresolved auto route")
	}
	if len(out) != 1 {
		t.Fatal("no saved route")
	}
	r := <-out
	failed := r
	failed.err = chatStatus(500)
	c.applyChat(t.Context(), out, &s.Chat, failed)
	if s.Chat.Turns[0].Answer != "No match" || s.Chat.Turns[0].Depth != "auto" {
		t.Fatal("metadata failure overwrote transcript")
	}
	s.Chat.ThreadID = "other"
	c.applyChat(t.Context(), out, &s.Chat, r)
	if s.Chat.Turns[0].Depth != "auto" {
		t.Fatal("applied metadata across threads")
	}
	s.Chat.ThreadID = "th"
	c.applyChat(t.Context(), out, &s.Chat, r)
	s, _ = chatCommand(s, "/why", true)
	if !strings.Contains(s.Chat.Info, "grounded · Selected passages") || s.Chat.Turns[0].Answer != "No match" || s.Chat.secondOpinionUnavailable() == "" {
		t.Fatal("missing routing reason, lost answer or enabled unsupported challenge")
	}
}
