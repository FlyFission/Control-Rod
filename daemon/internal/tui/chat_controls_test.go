package tui

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/charmbracelet/x/ansi"
)

func twoModelState() AppState {
	s := chatFixture()
	s.Chat.Binding.Challenge = true
	s.Chat.Binding.Challenger = "other-local"
	s.Chat.ThreadID = "th"
	return s
}

// A control activation and a message submission always take separate keys.
func chooseChatControl(t *testing.T, s AppState, focus int) AppState {
	t.Helper()
	for i := 0; i < focus; i++ {
		s = typeKeys(s, KeyEvent{Kind: KeyTab})
	}
	if s.Chat.Focus != focus {
		t.Fatal("focus order changed")
	}
	before := s.Chat.Draft
	s, a := Update(s, KeyEvent{Kind: KeyEnter})
	if a.Kind != ActionNone || s.Chat.Draft != before || s.Chat.Dialog == "" {
		t.Fatal("control sent or lost the draft")
	}
	return s
}

func TestChatKeyboardMenuAndReset(t *testing.T) {
	s := typeKeys(twoModelState(), runes("draft")...)
	initial := Render(s)
	for _, label := range []string{"Tab menu", "Depth", "Sources", "Second opinion", "Model", "Commands", "Code"} {
		if !strings.Contains(initial, label) {
			t.Error("missing control", label)
		}
	}
	s = chooseChatControl(t, s, focusDepth)
	for _, d := range depths {
		if !strings.Contains(Render(s), d) {
			t.Error("missing depth", d)
		}
	}
	enter := KeyEvent{Kind: KeyEnter}
	down := KeyEvent{Kind: KeyDown}
	s, a := Update(typeKeys(s, down), enter)
	if s.Chat.Depth != "Quick" || a.Kind != ActionNone || s.Chat.Draft != "draft" {
		t.Fatal("depth selection")
	}
	s = chooseChatControl(t, s, focusModel)
	s, a = Update(typeKeys(s, down), enter)
	if !s.Chat.UseChallenger || a.Kind != ActionNone || !strings.Contains(Render(s), "other-local") {
		t.Fatal("model selection")
	}
	s, a = Update(s, enter)
	if a.Kind != ActionNone || s.Chat.Dialog != "Confirm scope" {
		t.Fatal("skipped route confirmation")
	}
	s, a = Update(typeKeys(s, down), enter)
	if a.Kind != ActionChatSend || a.Reason != "quick" || s.Chat.Depth != "" || s.Chat.UseChallenger || !s.Chat.Turns[0].useChallenger {
		t.Fatal("turn settings not applied once")
	}
	s = typeKeys(s, KeyEvent{Kind: KeyBackTab})
	if frame := Render(s); !strings.Contains(frame, "[Stop]") || !strings.Contains(frame, "Tab menu") {
		t.Fatal("stop hidden")
	}
	for _, l := range strings.Split(Render(s), "\n") {
		if ansi.StringWidth(l) > 80 {
			t.Fatal("overwide", l)
		}
	}
}

func TestChatKeyboardSourcesAndSecondOpinion(t *testing.T) {
	s := typeKeys(twoModelState(), runes("draft")...)
	s = chooseChatControl(t, s, focusSources)
	enter := KeyEvent{Kind: KeyEnter}
	down := KeyEvent{Kind: KeyDown}
	s = typeKeys(s, down, down, enter, KeyEvent{Kind: KeyPaste, Text: "key\tvalue\r\na\t10"}, enter)
	if !s.Chat.Table || s.Chat.Source != "key\tvalue\na\t10" || s.Chat.Draft != "draft" {
		t.Fatal("table lost structure or draft")
	}
	s = chooseChatControl(t, s, focusOpinion)
	if !strings.Contains(Render(s), "question first") || len(s.Chat.Options) != 0 {
		t.Fatal("missing availability reason")
	}
	s = typeKeys(s, KeyEvent{Kind: KeyEsc})
	s.Chat.Turns = []ChatTurn{{TurnID: "first", Question: "basis", State: "completed", Model: "fixture", Depth: "grounded", Citations: []ChatCitation{pinnedPassage(t)}}}
	s = chooseChatControl(t, s, focusOpinion)
	if !strings.Contains(Render(s), "No answer history") {
		t.Fatal("missing preview")
	}
	s, a := Update(s, enter)
	if a.Kind != ActionNone || s.Chat.Draft != "draft" {
		t.Fatal("did not default to cancel")
	}
	s = chooseChatControl(t, s, focusOpinion)
	s, a = Update(typeKeys(s, down), enter)
	if a.Kind != ActionChatSend || s.Chat.Draft != "draft" || a.PromptText != "basis" || s.Chat.ChallengeOf != "first" {
		t.Fatal("wrong challenge scope")
	}
}

func TestChatSeatRequest(t *testing.T) {
	for _, tc := range []struct {
		mode string
		want bool
	}{{"quick", true}, {"primary", false}, {"table", false}, {"council", false}, {"challenge", false}} {
		t.Run(tc.mode, func(t *testing.T) {
			s := twoModelState()
			s.Chat.UseChallenger = tc.mode != "primary"
			switch tc.mode {
			case "table":
				s.Chat.Table = true
				s.Chat.Source = "a\tb"
			case "council":
				s.Chat.Depth = "Council"
			case "challenge":
				s.Chat.ChallengeOf = "first"
				s.Chat.Turns = []ChatTurn{{TurnID: "first"}}
			}
			s, a := sendChat(s, "ask")
			c := testChatClient(t, func(w http.ResponseWriter, r *http.Request) {
				var body map[string]any
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Error(err)
				}
				seat, ok := body["seat"]
				if ok != tc.want || (ok && seat != "challenger") || body["model"] != nil {
					t.Error("unexpected seat or model")
				}
				if tc.mode == "table" && !strings.Contains(string(mustEncodeSource(t, body["sources"])), ".tsv") {
					t.Error("missing table label")
				}
				io.WriteString(w, `{"turnId":"tr"}`)
			})
			results := make(chan chatResult, 1)
			c.perform(t.Context(), results, a, s.Chat)
			if r := <-results; r.err != nil {
				t.Fatal(r.err)
			}
		})
	}
}

func mustEncodeSource(t *testing.T, source any) []byte {
	b, err := json.Marshal(source)
	if err != nil {
		t.Error(err)
	}
	return b
}

func TestChatAccessibleControls(t *testing.T) {
	var reader chatReader
	s := chatFixture()
	if !strings.Contains(reader.announce(s), "Tab for depth") {
		t.Fatal("no keyboard hint")
	}
	s = typeKeys(s, KeyEvent{Kind: KeyTab})
	if out := reader.announce(s); !strings.Contains(out, "Depth") || !strings.Contains(out, "Auto") {
		t.Fatal(out)
	}
	s = typeKeys(s, KeyEvent{Kind: KeyEnter})
	if !strings.Contains(reader.announce(s), "Unavailable without two") {
		t.Fatal("missing Council availability")
	}
}

func TestChatSecondOpinionUsesOtherSeat(t *testing.T) {
	for _, source := range []string{"fixture", "other-local"} {
		s := twoModelState()
		s.Chat.Turns = []ChatTurn{{TurnID: "first", Question: "basis", Model: source, State: "completed", Depth: "grounded", Citations: []ChatCitation{pinnedPassage(t)}}}
		prev := s.Chat.Turns[0].TurnID
		s = chooseChatControl(t, s, focusOpinion)
		expected := "other-local"
		if source == "other-local" {
			expected = "fixture"
		}
		if !strings.Contains(s.Chat.Info, "Local · "+expected) {
			t.Fatal("wrong preview destination")
		}
		s, a := Update(typeKeys(s, KeyEvent{Kind: KeyDown}), KeyEvent{Kind: KeyEnter})
		if a.Kind != ActionChatSend || s.Chat.ChallengeOf != prev || s.Chat.Turns[1].Model != expected || s.Chat.Turns[1].useChallenger {
			t.Fatal("wrong second opinion model")
		}
	}
}

func TestChatLookupRequiresPairingButNoModel(t *testing.T) {
	s := chatFixture()
	s.Chat.Binding.Model = ""
	s = typeKeys(s, runes("A-12")...)
	s, a := Update(s, KeyEvent{Kind: KeyEnter})
	if a.Kind != ActionNone || s.Chat.Draft != "A-12" {
		t.Fatal("ordinary turn without a model")
	}
	s.Chat.Table = true
	s.Chat.Source = "item\tversion\nA-12\t1.0"
	s, a = Update(s, KeyEvent{Kind: KeyEnter})
	if a.Kind != ActionNone || !strings.Contains(s.Chat.Info, "TSV lookup · no model") {
		t.Fatal("lookup preview absent")
	}
	s, a = Update(typeKeys(s, KeyEvent{Kind: KeyDown}), KeyEvent{Kind: KeyEnter})
	if a.Kind != ActionChatSend || !s.Chat.Turns[0].Lookup || s.Chat.Turns[0].useChallenger {
		t.Fatal("wrong lookup routing")
	}
}

func TestChatQuickSecondOpinionWithoutEvidence(t *testing.T) {
	s := twoModelState()
	s.Chat.Turns = []ChatTurn{{TurnID: "first", Model: "fixture", State: "completed", Depth: "quick", Question: "Define a release candidate"}}
	s = chooseChatControl(t, s, focusOpinion)
	if !strings.Contains(s.Chat.Info, "No sources. No answer history.") {
		t.Fatal("unexpected disclosure preview")
	}
	s, a := Update(typeKeys(s, KeyEvent{Kind: KeyDown}), KeyEvent{Kind: KeyEnter})
	if a.Kind != ActionChatSend || a.PromptText != "Define a release candidate" || s.Chat.ChallengeOf != "first" || s.Chat.Turns[1].ParentTurnID != "" {
		t.Fatal("incorrect Quick second opinion")
	}
}
