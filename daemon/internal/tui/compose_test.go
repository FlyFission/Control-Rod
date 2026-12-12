package tui

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func composeState() AppState {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.PromptRepo = "/repos/acme"
	return st
}

// The room opens ready to type: letters that used to be room keys are text.
func TestTypeFirstLettersAreText(t *testing.T) {
	st := composeState()
	for _, r := range "qsc1!S" {
		var act Action
		st, act = Update(st, KeyEvent{Kind: KeyRune, Rune: r})
		if act.Kind != ActionNone {
			t.Fatalf("%q in the prompt must type, got action %v", r, act.Kind)
		}
	}
	if st.PromptBuffer != "qsc1!S" || st.Level != Level2Fleet || st.ScramConfirm {
		t.Fatalf("got %q level=%v scram=%v", st.PromptBuffer, st.Level, st.ScramConfirm)
	}
	// Up/Down on an empty prompt move into the work list; with a draft they don't.
	st = composeState()
	st, _ = Update(st, KeyEvent{Kind: KeyDown})
	if st.PromptMode {
		t.Fatal("Down on an empty prompt goes to the work list")
	}
	st = composeState()
	st = typeKeys(st, runes("fix")...)
	st, _ = Update(st, KeyEvent{Kind: KeyDown})
	if !st.PromptMode {
		t.Fatal("Down with a draft stays in the prompt")
	}
}

// / commands run from the prompt; // starts a task with a slash; unknown commands keep the text.
func TestSlashCommands(t *testing.T) {
	cases := map[string]ActionKind{"/code": ActionCode, "/shell": ActionShell, "/sh": ActionShell, "/c": ActionCode}
	for in, want := range cases {
		st := typeKeys(composeState(), runes(in)...)
		st, act := Update(st, KeyEvent{Kind: KeyEnter})
		if act.Kind != want || act.RepoPath != "/repos/acme" || st.PromptBuffer != "" {
			t.Fatalf("%s: got %+v buffer %q", in, act, st.PromptBuffer)
		}
	}
	st := typeKeys(composeState(), runes("/scram")...)
	st, act := Update(st, KeyEvent{Kind: KeyEnter})
	if !st.ScramConfirm || st.ScramChoice != 0 || act.Kind != ActionNone {
		t.Fatal("/scram opens the confirmation on Cancel")
	}
	st = typeKeys(composeState(), runes("/quit")...)
	st, act = Update(st, KeyEvent{Kind: KeyEnter})
	if !st.QuitConfirm || act.Kind != ActionNone || !strings.Contains(Render(st), "keep running in Control Rod") {
		t.Fatalf("/quit says what keeps running first:\n%s", Render(st))
	}
	if _, act = Update(st, KeyEvent{Kind: KeyEnter}); act.Kind != ActionQuit {
		t.Fatal("Enter on the quit summary quits")
	}
	if st2, _ := Update(st, KeyEvent{Kind: KeyEsc}); st2.QuitConfirm {
		t.Fatal("Esc stays")
	}
	st = typeKeys(composeState(), runes("/s")...)
	if out := Render(st); !strings.Contains(out, "/shell") || !strings.Contains(out, "/scram") || strings.Contains(out, "/quit") {
		t.Fatalf("the menu lists what the typed word could become:\n%s", out)
	}
	if st2, act := Update(st, KeyEvent{Kind: KeyEnter}); act.Kind != ActionNone || st2.PromptBuffer != "/s" {
		t.Fatal("an ambiguous command keeps the text")
	}
	st = typeKeys(composeState(), runes("/nope")...)
	if st2, act := Update(st, KeyEvent{Kind: KeyEnter}); act.Kind != ActionNone || st2.PromptBuffer != "/nope" || !strings.Contains(st2.StatusToast, "//") {
		t.Fatalf("unknown command keeps the text and says how to send it: %q", st2.StatusToast)
	}
	st = typeKeys(composeState(), runes("//etc/hosts is wrong")...)
	if _, act := Update(st, KeyEvent{Kind: KeyEnter}); act.Kind != ActionDispatchPrompt || act.PromptText != "/etc/hosts is wrong" {
		t.Fatalf("// sends a task starting with a slash: %+v", act)
	}
}

// A sent task gets a receipt that follows it into the list; a failure keeps the text.
func TestReceiptFollowsTheTask(t *testing.T) {
	st := typeKeys(composeState(), runes("Fix the login typo")...)
	st, act := Update(st, KeyEvent{Kind: KeyEnter})
	if act.Kind != ActionDispatchPrompt || st.Receipt.Stage != "sending" || !st.PromptMode || st.PromptBuffer != "" {
		t.Fatalf("sending: %+v %+v", act, st.Receipt)
	}
	st = ApplyDispatch(st, act.PromptText, DispatchResult{CardID: "WP-NEW"}, nil)
	if st.Receipt.Stage != "accepted" || !strings.Contains(st.Receipt.Line(), "WP-NEW") || len(st.History) != 1 {
		t.Fatalf("accepted: %+v history=%v", st.Receipt, st.History)
	}
	snap := st.Snapshot
	snap.Fleet = append(snap.Fleet, FleetItem{ID: "WP-NEW", Summary: "Fix the login typo", State: "working"})
	st = ApplySnapshot(st, snap)
	if st.Receipt.Stage != "listed" || st.SelectedID != "WP-NEW" {
		t.Fatalf("listed: %+v selected=%s", st.Receipt, st.SelectedID)
	}
	// A failure with a new draft in the prompt: kept, and back after that draft is sent.
	st = typeKeys(st, runes("second")...)
	st = ApplyDispatch(st, "first", DispatchResult{}, errors.New("API is down"))
	if st.PromptBuffer != "second" || len(st.Unsent) != 1 || st.Receipt.Stage != "failed" {
		t.Fatalf("failure with a draft: %q %v", st.PromptBuffer, st.Unsent)
	}
	st, _ = Update(st, KeyEvent{Kind: KeyEnter})
	if st.PromptBuffer != "first" {
		t.Fatalf("the failed task comes back after the draft is sent: %q", st.PromptBuffer)
	}
}

// Ctrl+R lists sent tasks; choosing puts one in the prompt and never sends; Esc restores the draft.
func TestHistoryRecallsWithoutSending(t *testing.T) {
	st := composeState()
	st.History = []string{"add retries", "fix the login typo", "write docs"}
	st = typeKeys(st, runes("draft")...)
	st, _ = Update(st, KeyEvent{Kind: KeyCtrl, Rune: 'r'})
	if !st.Hist.Open || !strings.Contains(Render(st), "TASKS YOU SENT") {
		t.Fatal("Ctrl+R opens past tasks")
	}
	st = typeKeys(st, runes("log")...)
	st, act := Update(st, KeyEvent{Kind: KeyEnter})
	if act.Kind != ActionNone || st.PromptBuffer != "fix the login typo" || st.Hist.Open {
		t.Fatalf("choosing puts it in the prompt without sending: %q %v", st.PromptBuffer, act.Kind)
	}
	st, _ = Update(st, KeyEvent{Kind: KeyCtrl, Rune: 'r'})
	st, _ = Update(st, KeyEvent{Kind: KeyUp})
	st, _ = Update(st, KeyEvent{Kind: KeyEsc})
	if st.PromptBuffer != "fix the login typo" {
		t.Fatalf("Esc puts the draft back: %q", st.PromptBuffer)
	}
	// Kept on disk, private, newest last, no repeats.
	path := filepath.Join(t.TempDir(), "task-history")
	saveHistory(path, AddHistory([]string{"a", "b"}, "a"))
	if got := loadHistory(path); strings.Join(got, ",") != "b,a" {
		t.Fatalf("history round trip: %v", got)
	}
	if fi, err := os.Stat(path); err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("history must be private: %v %v", fi, err)
	}
}

// In the work list, / filters (Esc clears first, then goes back to typing), and the footer
// names what Enter does.
func TestWorkListFilterAndLabeledEnter(t *testing.T) {
	st := composeState()
	st, _ = Update(st, KeyEvent{Kind: KeyEsc})
	if !strings.Contains(Render(st), "Enter decide") {
		t.Fatalf("Enter is labeled for work that needs you:\n%s", Render(st))
	}
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: '/'})
	st = typeKeys(st, runes("ollama")...)
	if rows := st.Rows(); len(rows) != 1 || !strings.Contains(rows[0].Summary, "Ollama") {
		t.Fatalf("filter narrows the list: %+v", rows)
	}
	st, _ = Update(st, KeyEvent{Kind: KeyEnter})
	if !strings.Contains(Render(st), "Enter details") {
		t.Fatal("Enter on running work opens details")
	}
	st, _ = Update(st, KeyEvent{Kind: KeyEsc})
	if st.Filter != "" || st.PromptMode {
		t.Fatal("first Esc clears the filter")
	}
	st, _ = Update(st, KeyEvent{Kind: KeyEsc})
	if !st.PromptMode {
		t.Fatal("next Esc goes back to typing")
	}
}
