package tui

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestChatDelayedThreadChangePreservesLocalScope(t *testing.T) {
	enter, down := KeyEvent{Kind: KeyEnter}, KeyEvent{Kind: KeyDown}
	for _, edit := range []string{"draft", "selection", "editor", "model"} {
		t.Run(edit, func(t *testing.T) {
			s := twoModelState()
			s.Chat.Brief = "private brief"
			c := &ChatClient{}
			s, a := Update(typeKeys(s, runes("/threads")...), enter)
			if a.Kind != ActionChatThreads {
				t.Fatal("thread list")
			}
			c.applyChat(t.Context(), nil, &s.Chat, chatResult{op: "threads", binding: s.Chat.Binding, threads: []ChatThread{{ID: "other"}}})
			s, a = Update(s, enter)
			if a.Kind != ActionChatRestore || a.Path != "other" {
				t.Fatal("opening thread")
			}
			switch edit {
			case "draft":
				s = typeKeys(s, runes("secret draft")...)
			case "selection", "editor":
				s = typeKeys(chooseChatControl(t, s, focusSources), down, enter, KeyEvent{Kind: KeyPaste, Text: "secret source"})
				if edit == "selection" {
					s = typeKeys(s, enter)
				}
			case "model":
				s = typeKeys(chooseChatControl(t, s, focusModel), down, enter)
			}
			before := s.Chat
			c.applyChat(t.Context(), nil, &s.Chat, chatResult{op: "restore", thread: "other", binding: s.Chat.Binding, turns: []ChatTurn{{TurnID: "unrelated", State: "completed", Answer: "foreign"}}})
			if s.Chat.ThreadID != "th" || s.Chat.Loading || s.Chat.Notice == "" || s.Chat.Draft != before.Draft || s.Chat.Brief != before.Brief || s.Chat.Edit != before.Edit || s.Chat.Source != before.Source || s.Chat.UseChallenger != before.UseChallenger || strings.Contains(Render(s), "foreign") {
				t.Error("pending thread replaced local work")
			}
		})
	}
}

func reopenComparison(t *testing.T, body string, key KeyKind) AppState {
	t.Helper()
	s := twoModelState()
	c := testChatClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/chat/threads/th" || r.Method != "GET" {
			t.Error("unexpected request")
		}
		io.WriteString(w, body)
	})
	s.Chat.Threads = []ChatThread{{ID: "th"}}
	s.Chat.threadList()
	s, a := Update(s, KeyEvent{Kind: KeyEnter})
	out := make(chan chatResult, 1)
	c.perform(t.Context(), out, a, s.Chat)
	c.applyChat(t.Context(), out, &s.Chat, <-out)
	if s.Chat.Dialog == "Branches" {
		if !strings.Contains(Render(s), "Second opinion") {
			t.Error("branch purpose hidden")
		}
		s = typeKeys(s, KeyEvent{Kind: key})
	}
	return s
}

const quickPair = `{"id":"th","turns":[
    {"turnId":"orig","question":"Why?","model":"fixture","depth":"quick","state":"completed","answer":"First [2]","citations":[]},
    {"turnId":"alt","question":"Why?","model":"other-local","depth":"quick","state":"completed","answer":"Second [1]","challengeOf":"orig","citations":[]}]}`

func TestChatCompareReopensWithoutSiblingHistory(t *testing.T) {
	for _, key := range []KeyKind{KeyEsc, KeyEnter} {
		s := reopenComparison(t, quickPair, key)
		if len(s.Chat.Turns) != 1 || strings.Contains(Render(s), "First [2]") || !strings.Contains(Render(s), "Compare") {
			t.Fatal("missing local control or sibling entered history")
		}
		s = chooseChatControl(t, s, focusOpinion)
		for _, want := range []string{"First [2]", "Second [1]", "No frozen passages", "Invalid", "shared local runtime"} {
			if !strings.Contains(Render(s), want) {
				t.Errorf("missing %s in %s", want, Render(s))
			}
		}
		s = typeKeys(s, KeyEvent{Kind: KeyEsc})
		s, a := Update(typeKeys(s, runes("/compare")...), KeyEvent{Kind: KeyEnter})
		if a.Kind != ActionNone || !strings.Contains(Render(s), "First [2]") {
			t.Fatal("slash command did not compare locally")
		}
		(&ChatClient{}).applyChat(t.Context(), nil, &s.Chat, chatResult{op: "capabilities", binding: ChatBinding{Actor: "other"}})
		if !s.Chat.Revoked || strings.Contains(Render(s), "First [2]") {
			t.Fatal("comparison survived authorization reset")
		}
	}
}

func frozenPair() string {
	var citations []string
	for i := 1; i <= 4; i++ {
		q := fmt.Sprintf("frozen line %d", i)
		citations = append(citations, fmt.Sprintf(`{"id":"ref-%d","sourceId":"file-1","title":"Study","revision":"v1","authority":"Attached text","date":null,"historical":false,"digest":"%064d","excerptDigest":"%x","locator":"L%d","quote":%q}`, i, 1, sha256.Sum256([]byte(q)), i, q))
	}
	body := strings.ReplaceAll(quickPair, "quick", "grounded")
	body = strings.ReplaceAll(body, "[]", "["+strings.Join(citations, ",")+"]")
	body = strings.Replace(body, "First [2]", `First [1] [2] [2] [0] [01] [98765432109876543210987654321] [４]\u001b]52;c;clipboard\u0007\u202e`, 1)
	return strings.Replace(body, "Second [1]", "Second [1] [3] [9]", 1)
}

func TestChatCompareFrozenCitations(t *testing.T) {
	s := chooseChatControl(t, reopenComparison(t, frozenPair(), KeyEsc), focusOpinion)
	var pages string
	for range 8 {
		pages += Render(s)
		s = typeKeys(s, KeyEvent{Kind: KeyPageDown})
	}
	if strings.ContainsAny(pages, "\x1b\x07\u202e") || strings.Contains(pages, "clipboard") {
		t.Fatal("terminal injection")
	}
	for _, want := range []string{"Both answers [1]", "Original only [2]", "Second opinion only [3]", "Uncited [4]", "Invalid (fixture) [0] [01] [98765432109876543210987654321]", "Invalid (other-local) [9]", "First [1]", "Second [1]", "frozen line 4"} {
		if !strings.Contains(pages, want) {
			t.Errorf("missing %s", want)
		}
	}
}

func TestChatCompareRejectsAmbiguousPairs(t *testing.T) {
	for _, pair := range [][2]string{{`"id":"th"`, `"id":"other"`}, {`"turnId":"orig"`, `"turnId":"alt"`}, {"Why?", "Why? "}, {"fixture", "other-local"}, {"fixture", "Other-local:latest"}, {"grounded", "council"}, {`"model":"fixture"`, `"model":"fixture","lookup":true`}, {`"model":"fixture"`, `"model":"fixture","seats":["a","b"]`}, {"ref-1", "ref-2"}, {"file-1", "file-2"}, {"Study", "study"}, {"v1", "v2"}, {"L1", "L2"}, {"Attached text", "Source"}, {"null", `"new"`}, {"false", "true"}, {"frozen line 1", "frozen line x"}, {strings.Repeat("0", 63) + "1", strings.Repeat("a", 64)}} {
		t.Run(pair[0], func(t *testing.T) {
			s := reopenComparison(t, strings.Replace(frozenPair(), pair[0], pair[1], 1), KeyEsc)
			s, a := Update(typeKeys(s, runes("/compare")...), KeyEvent{Kind: KeyEnter})
			if a.Kind != ActionNone || strings.Contains(s.Chat.Info, "First [1]") || strings.Contains(s.Chat.Info, "Both answers") {
				t.Fatal("compared unrelated records")
			}
		})
	}
}

func TestChatCompareAfterConfirmedOpinion(t *testing.T) {
	var data struct{ Turns []ChatTurn }
	if err := json.Unmarshal([]byte(frozenPair()), &data); err != nil {
		t.Fatal(err)
	}
	original, alternate := data.Turns[0], data.Turns[1]
	s := twoModelState()
	s.Chat.Turns = []ChatTurn{original}
	s.Chat.Source, s.Chat.Draft = "private selection", "later draft"
	s = chooseChatControl(t, s, focusOpinion)
	for _, want := range []string{"Why?", "frozen line 1", "frozen line 4", "other-local", "No answer history"} {
		if !strings.Contains(s.Chat.Info, want) {
			t.Fatalf("missing preview %s", want)
		}
	}
	if strings.Contains(s.Chat.Info, "First [1]") || strings.Contains(s.Chat.Info, "private selection") {
		t.Fatal("preview leaked other content")
	}
	c := testChatClient(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.RequestURI() {
		case "/chat/threads/th/turns":
			var payload map[string]any
			if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || len(payload) != 5 || payload["question"] != "Why?" || payload["challengeOf"] != "orig" || payload["parentTurnId"] != nil || payload["depth"] != "auto" || payload["requestKey"] == nil {
				t.Error("wrong opinion scope")
			}
			io.WriteString(w, `{"turnId":"alt"}`)
		case "/chat/turns/alt/events?after=0":
			for i, p := range alternate.Citations {
				event, _ := json.Marshal(p)
				fmt.Fprintf(w, "data: {\"turnId\":\"alt\",\"seq\":%d,\"kind\":\"source\",\"citation\":%s}\n\n", i+1, event)
			}
			io.WriteString(w, "data: {\"turnId\":\"alt\",\"seq\":5,\"kind\":\"delta\",\"text\":\"Second [1] [3] [9]\"}\n\ndata: {\"turnId\":\"alt\",\"seq\":6,\"kind\":\"finished\",\"state\":\"completed\"}\n\n")
		case "/chat/turns/alt":
			alternate.Seq = 6
			json.NewEncoder(w).Encode(alternate)
		case "/chat/threads/th":
			io.WriteString(w, frozenPair())
		default:
			t.Error("unexpected dispatch")
		}
	})
	enter, down := KeyEvent{Kind: KeyEnter}, KeyEvent{Kind: KeyDown}
	s, a := Update(typeKeys(s, down), enter)
	if a.Kind != ActionChatSend {
		t.Fatal("failed to confirm")
	}
	out := make(chan chatResult, 10)
	c.perform(t.Context(), out, a, s.Chat.requestCopy())
	for range 8 {
		select {
		case r := <-out:
			c.applyChat(t.Context(), out, &s.Chat, r)
		case <-time.After(3 * time.Second):
			t.Fatal("no opinion response")
		}
	}
	if len(s.Chat.Turns) != 1 || s.Chat.Draft != "later draft" || s.Chat.Source != "private selection" {
		t.Fatal("sibling or scope entered history")
	}
	s = chooseChatControl(t, s, focusOpinion)
	if !strings.Contains(s.Chat.Info, "Original only [2]") {
		t.Fatal("comparison lost after send")
	}
	s = typeKeys(s, KeyEvent{Kind: KeyEsc})
	s.Chat.Draft, s.Chat.Source = "", ""
	s = typeKeys(s, runes("/refresh")...)
	s, a = Update(typeKeys(s, enter, down), enter)
	if a.Kind != ActionChatRestore {
		t.Fatal("refresh not requested")
	}
	c.perform(t.Context(), out, a, s.Chat)
	c.applyChat(t.Context(), out, &s.Chat, <-out)
	s = chooseChatControl(t, typeKeys(s, enter), focusOpinion)
	if !strings.Contains(s.Chat.Info, "Original only [2]") {
		t.Fatal("comparison lost after refresh")
	}
}

func TestChatCompareIncomplete(t *testing.T) {
	for _, state := range []string{"interrupted", "failed", "cancelled"} {
		body := strings.Replace(frozenPair(), `"completed"`, `"`+state+`"`, 1)
		s := chooseChatControl(t, reopenComparison(t, body, KeyEnter), focusOpinion)
		if !strings.Contains(Render(s), "Incomplete") || strings.Contains(s.Chat.Info, "Both answers") || strings.Contains(s.Chat.Info, "Invalid") {
			t.Fatal("claims about incomplete answers")
		}
	}
}

func pinnedPassage(t *testing.T) ChatCitation {
	t.Helper()
	var data struct{ Turns []ChatTurn }
	if err := json.Unmarshal([]byte(frozenPair()), &data); err != nil {
		t.Fatal(err)
	}
	return data.Turns[0].Citations[0]
}

func TestChatCompareLiveQuickRequiresMatchingReceipt(t *testing.T) {
	for _, change := range []string{"", "question", "model", "link", "sources", "seat"} {
		t.Run(change, func(t *testing.T) {
			s := reopenComparison(t, quickPair, KeyEsc)
			// A live Quick stream contains no source events. The saved array is [].
			last := &s.Chat.Turns[0]
			saved := *last
			last.Citations = nil
			last.Depth = "auto"
			switch change {
			case "question":
				saved.Question += "!"
			case "model":
				saved.Model = "third"
			case "link":
				saved.ChallengeOf = "other"
			case "sources":
				saved.Citations = []ChatCitation{pinnedPassage(t)}
			case "seat":
				saved.Seats = []string{"a", "b"}
			}
			(&ChatClient{}).applyChat(t.Context(), nil, &s.Chat, chatResult{op: "route", binding: s.Chat.Binding, thread: "th", turn: "alt", turns: []ChatTurn{saved}})
			s = chooseChatControl(t, s, focusOpinion)
			if strings.Contains(s.Chat.Info, "No frozen passages") != (change == "") {
				t.Fatal("wrong scope after receiving saved route")
			}
		})
	}
}

func TestChatCompareStaleThreadAndUnsafePreview(t *testing.T) {
	s := reopenComparison(t, quickPair, KeyEnter)
	s.Chat.ThreadID = "different"
	s = chooseChatControl(t, s, focusOpinion)
	if strings.Contains(s.Chat.Info, "First [2]") {
		t.Error("displayed stale linked text")
	}
	s = twoModelState()
	s.Chat.Turns = []ChatTurn{{TurnID: "first", Question: "go\x1b]52;c;hidden\a", Answer: "done", State: "completed", Depth: "quick", Model: "fixture"}}
	s = chooseChatControl(t, s, focusOpinion)
	_, a := Update(typeKeys(s, KeyEvent{Kind: KeyDown}), KeyEvent{Kind: KeyEnter})
	if a.Kind != ActionNone {
		t.Error("confirmed hidden question content")
	}
}

func TestChatCompareLinkedChild(t *testing.T) {
	// The API defaults an omitted parent to the latest turn, even for a challenge.
	body := strings.Replace(quickPair, `"challengeOf":"orig"`, `"challengeOf":"orig","parentTurnId":"orig"`, 1)
	s := reopenComparison(t, body, KeyEsc)
	s, a := Update(typeKeys(s, runes("/compare")...), KeyEvent{Kind: KeyEnter})
	if a.Kind != ActionNone || !strings.Contains(s.Chat.Info, "First [2]") || !strings.Contains(s.Chat.Info, "Second [1]") {
		t.Fatal("a valid alternate can also be a child of the original")
	}
}
