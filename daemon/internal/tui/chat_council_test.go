package tui

import (
	"context"
	"strings"
	"testing"
)

func TestChatCouncilKeepsEachAnswerApart(t *testing.T) {
	s := chatFixture()
	s.Chat = ChatState{Enabled: true, Scroll: -1, Busy: true, ThreadID: "th",
		Binding: ChatBinding{Enabled: true, Actor: "Ada", Org: "Research", Model: "First", Challenger: "Second", Challenge: true, Cost: "subscription"},
		Turns:   []ChatTurn{{TurnID: "t", State: "running", Depth: "council", Question: "Why?"}}}
	if !s.Chat.Binding.ready() {
		t.Fatal("an assistant on the owner's plan is not usable")
	}
	c := &ChatClient{}
	for i, e := range []chatEvent{
		{Kind: "reply", Seat: "one", Text: "First", State: "running"},
		{Kind: "delta", Seat: "one", Text: "Own words"},
		{Kind: "reply", Seat: "two", Text: "Second", State: "running"},
		{Kind: "reply", Seat: "two", Text: "Plan limit reached", State: "failed"},
		{Kind: "challenge", Seat: "one", Text: "Still holds"},
		{Kind: "link", Text: "A page"},
		{Kind: "delta", Text: "Together"},
		{Kind: "finished", State: "completed"},
	} {
		e.Seq = i + 1
		c.applyChat(context.Background(), nil, &s.Chat, chatResult{op: "event", binding: s.Chat.Binding, thread: "th", turn: "t", event: e})
	}
	if s.Chat.Turns[0].Answer != "Together" || s.Chat.Busy {
		t.Fatalf("answers were mixed: %+v", s.Chat.Turns[0])
	}
	got := strings.Join(chatRows(s), "\n") + Render(s)
	for _, want := range []string{"Together", "Own words", "Still holds", "Plan limit reached", "On your plans"} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q", want)
		}
	}
}
