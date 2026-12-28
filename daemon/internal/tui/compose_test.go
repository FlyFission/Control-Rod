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
	cases := map[string]ActionKind{"/agent": ActionCode, "/shell": ActionShell, "/sh": ActionShell}
	for in, want := range cases {
		st := typeKeys(composeState(), runes(in)...)
		st, act := Update(st, KeyEvent{Kind: KeyEnter})
		if act.Kind != want || act.RepoPath != "/repos/acme" || st.PromptBuffer != "" {
			t.Fatalf("%s: got %+v buffer %q", in, act, st.PromptBuffer)
		}
	}
	for _, cmd := range []string{"/code", "/c", "/a", "/agen", "/agent now", "/code fix this", "/ch"} {
		st := typeKeys(composeState(), runes(cmd)...)
		st, a := Update(st, KeyEvent{Kind: KeyEnter})
		if a.Kind != ActionNone || st.Destination != Code || (cmd != "/code" && st.PromptBuffer != cmd) {
			t.Fatalf("unexpected action or mode for %s", cmd)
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

// A frame always fits its window: the list scrolls with the selection in view, the bottom
// row shortens, and a window too small says so.
func TestFrameFitsTheWindow(t *testing.T) {
	snap := DemoSnapshot(fixedTime())
	for i := 0; i < 30; i++ {
		snap.Fleet = append(snap.Fleet, FleetItem{ID: "WP-X" + strings.Repeat("x", i%3) + string(rune('A'+i)), Summary: "Task " + string(rune('A'+i)), State: "working"})
	}
	st := NewAppState(snap, NewPalette(ColorNone))
	st.Width, st.Height = 80, 24
	st.PromptMode = false
	for i := 0; i < 25; i++ {
		st, _ = Update(st, KeyEvent{Kind: KeyDown})
	}
	out := Render(st)
	if n := strings.Count(out, "\n"); n > 24 {
		t.Fatalf("frame is %d lines for a 24-line window:\n%s", n, out)
	}
	sel, _ := st.SelectedFleetItem()
	if !strings.Contains(out, sel.Summary) || !strings.Contains(out, "more above") {
		t.Fatalf("the selection stays in view, with what is above counted:\n%s", out)
	}
	if !strings.Contains(out, "? more") || !strings.Contains(out, "Enter details") {
		t.Fatalf("the bottom row shortens but keeps Enter first:\n%s", out)
	}
	st.Width, st.Height = 60, 15
	if out := Render(st); !strings.Contains(out, "at least 80 × 20") || !strings.Contains(out, "60 × 15") {
		t.Fatalf("a small window gets the size card:\n%s", out)
	}
	st.Height = 0 // a one-shot print draws every line
	st.Width = 120
	if out := Render(st); strings.Contains(out, "more above") {
		t.Fatal("no height limit means no scrolling")
	}
}

// A recalled or restored task that starts with a slash sends the task again; it never
// runs as a command.
func TestRecalledSlashTaskStaysATask(t *testing.T) {
	st := composeState()
	st.History = []string{"/shell is broken"}
	st, _ = Update(st, KeyEvent{Kind: KeyCtrl, Rune: 'r'})
	st, _ = Update(st, KeyEvent{Kind: KeyEnter})
	if st.PromptBuffer != "//shell is broken" {
		t.Fatalf("recall keeps it a task, got %q", st.PromptBuffer)
	}
	st, act := Update(st, KeyEvent{Kind: KeyEnter})
	if act.Kind != ActionDispatchPrompt || act.PromptText != "/shell is broken" {
		t.Fatalf("Enter resends the task, got %v %q", act.Kind, act.PromptText)
	}
	st = ApplyDispatch(composeState(), "/shell", DispatchResult{}, errors.New("down"))
	if st.PromptBuffer != "//shell" {
		t.Fatalf("a failed send comes back as a task, got %q", st.PromptBuffer)
	}
}

// F2 reaches SCRAM over any other box, and the history box scrolls with the choice.
func TestF2OverBoxesAndHistoryScroll(t *testing.T) {
	for name, open := range map[string]func(AppState) AppState{
		"quit":    func(s AppState) AppState { s.QuitConfirm = true; return s },
		"help":    func(s AppState) AppState { s.Help = true; return s },
		"history": func(s AppState) AppState { s, _ = Update(s, KeyEvent{Kind: KeyCtrl, Rune: 'r'}); return s },
	} {
		st, _ := Update(open(composeState()), KeyEvent{Kind: KeyF2})
		if !st.ScramConfirm || st.ScramChoice != 0 || st.QuitConfirm || st.Help || st.Hist.Open {
			t.Fatalf("%s: F2 opens SCRAM on Cancel", name)
		}
	}
	st := composeState()
	for i := 0; i < 12; i++ {
		st.History = AddHistory(st.History, "task "+string(rune('a'+i)))
	}
	st, _ = Update(st, KeyEvent{Kind: KeyCtrl, Rune: 'r'})
	for i := 0; i < 10; i++ {
		st, _ = Update(st, KeyEvent{Kind: KeyDown})
	}
	if out := Render(st); !strings.Contains(out, "▸ task b") {
		t.Fatalf("the chosen task is on screen:\n%s", out)
	}
}

// A box always stays in view, however tall what is behind it; a window too small takes
// no keys but q.
func TestBoxesStayInViewAndSmallWindowsWait(t *testing.T) {
	st := composeState()
	st.Width, st.Height = 100, 20
	st.PromptMode = false
	st, _ = Update(st, KeyEvent{Kind: KeyEnter}) // a review, taller than 20 lines
	st.QuitConfirm = true
	out := Render(st)
	if !strings.Contains(out, "QUIT THE CONTROL ROOM?") || strings.Count(out, "\n") > 20 {
		t.Fatalf("the quit box stays in view within 20 lines:\n%s", out)
	}
	st = composeState()
	st.Width, st.Height = 70, 20
	st, act := Update(st, KeyEvent{Kind: KeyRune, Rune: 'x'})
	if st.PromptBuffer != "" || act.Kind != ActionNone {
		t.Fatal("a window too small takes no typing")
	}
	st, _ = Update(st, KeyEvent{Kind: KeyF2})
	if !st.ScramConfirm || !strings.Contains(Render(st), "Esc closes it") {
		t.Fatal("F2 still opens SCRAM, and the card says how to close it")
	}
	if _, act = Update(st, KeyEvent{Kind: KeyEnter}); act.Kind != ActionNone {
		t.Fatal("SCRAM's choice waits for a window that shows it")
	}
	st, _ = Update(st, KeyEvent{Kind: KeyEsc})
	if st.ScramConfirm {
		t.Fatal("Esc closes the SCRAM box at the size card")
	}
	st, _ = Update(st, KeyEvent{Kind: KeyF2})
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 'q'})
	if _, act = Update(st, KeyEvent{Kind: KeyEnter}); act.Kind != ActionQuit {
		t.Fatal("q then Enter quits from the size card, even with SCRAM open")
	}
}

// Squeezed by a box, the frame keeps the prompt and its keys in view; a long filter fits.
func TestSqueezedFrameKeepsThePrompt(t *testing.T) {
	st := composeState()
	st.Width, st.Height = 80, 20
	st = typeKeys(st, runes("/")...)
	st.Receipt = Receipt{Text: "earlier", Stage: "accepted"}
	st.StatusToast = "a toast"
	out := Render(st)
	if strings.Count(out, "\n") > 20 || !strings.Contains(out, "Enter run the command") || !strings.Contains(out, "› /") {
		t.Fatalf("the prompt and keys stay in view:\n%s", out)
	}
	st = composeState()
	st.Width, st.PromptMode, st.Filter = 80, false, strings.Repeat("webhook ", 6)
	for _, l := range strings.Split(Render(st), "\n") {
		if VisibleWidth(l) > 80 {
			t.Fatalf("line wider than the window: %q", l)
		}
	}
}

// Esc clears a filter, then a second Esc goes back to typing.
func TestEscLeavesTheFilterThenTheList(t *testing.T) {
	st := composeState()
	st, _ = Update(st, KeyEvent{Kind: KeyEsc})
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: '/'})
	st = typeKeys(st, runes("webhook")...)
	st, _ = Update(st, KeyEvent{Kind: KeyEsc})
	if st.Filter != "" || st.PromptMode {
		t.Fatal("first Esc clears the filter")
	}
	st, _ = Update(st, KeyEvent{Kind: KeyEsc})
	if !st.PromptMode {
		t.Fatal("second Esc goes back to typing")
	}
}

// The history file is private, written fresh each time.
func TestHistoryFileIsPrivate(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "task-history")
	saveHistory(path, []string{"secret task"})
	fi, err := os.Stat(path)
	if err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("want 0600, got %v %v", fi, err)
	}
	if left, _ := filepath.Glob(filepath.Join(dir, ".task-history-*")); len(left) != 0 {
		t.Fatalf("no temp files left: %v", left)
	}
}

// A failed task saved behind a newer draft must not promise to resend on Enter;
// Enter sends the newer draft and then restores the failed task.
func TestDeferredFailureNamesWhatEnterDoes(t *testing.T) {
	st := typeKeys(composeState(), runes("current draft")...)
	st = ApplyDispatch(st, "previous task", DispatchResult{}, errors.New("offline"))
	if line := st.Receipt.Line(); !strings.Contains(line, "saved behind your current draft") ||
		strings.Contains(line, "Press Enter to try again") {
		t.Fatalf("receipt must describe the queued task, not the current draft: %q", line)
	}
	if out := Render(st); !strings.Contains(out, "1 unsent task(s) saved") {
		t.Fatalf("queued work must stay visible: %s", out)
	}
	st, act := Update(st, KeyEvent{Kind: KeyEnter})
	if act.Kind != ActionDispatchPrompt || act.PromptText != "current draft" || st.PromptBuffer != "previous task" {
		t.Fatalf("wrong task sent or restored: %+v, %q", act, st.PromptBuffer)
	}
}

func TestSelectedWorkLineNamesNextStep(t *testing.T) {
	st := composeState()
	it := FleetItem{ID: "WP-TEST", Stage: "VERIFY", NeedsYou: true, Cause: "Checker asked about the change"}
	for _, tc := range []struct {
		prompt, filter bool
		want           string
	}{
		{true, false, "Esc, then Enter review"},
		{false, true, "Enter keep filter, then review"},
		{false, false, "Enter review"},
	} {
		st.PromptMode, st.FilterMode = tc.prompt, tc.filter
		line := StripANSI(selectedWorkLine(st, it, 78))
		if !strings.Contains(line, tc.want) || !strings.Contains(line, "Checker asked about the change") {
			t.Fatalf("missing actionable reason in %q", line)
		}
	}
	st.Snapshot.Stale = true
	if line := selectedWorkLine(st, it, 78); !strings.Contains(line, "Last known: Needs you") {
		t.Fatalf("stale reading must not look current: %q", line)
	}
	st.Snapshot.Stale = false
	it.FirewallHeld = true
	if line := selectedWorkLine(st, it, 78); !strings.Contains(line, "held at the firewall") {
		t.Fatalf("a block must remain visible: %q", line)
	}
}

func TestOpenAndRecoverFromPrompt(t *testing.T) {
	st := typeKeys(composeState(), runes("/open")...)
	_, act := Update(st, KeyEvent{Kind: KeyEnter})
	if act.Kind != ActionOpenApp {
		t.Fatalf("open must go to the app: %+v", act)
	}
	st = composeState()
	st.Unsent = []string{"/shell is broken", "another task"}
	st = typeKeys(st, runes("/retry")...)
	st, act = Update(st, KeyEvent{Kind: KeyEnter})
	if act.Kind != ActionNone || st.PromptBuffer != "//shell is broken" || len(st.Unsent) != 1 {
		t.Fatalf("restore must not execute a command or send a task: %+v %q %v", act, st.PromptBuffer, st.Unsent)
	}
}

func TestQuitWarnsAboutSessionDrafts(t *testing.T) {
	st := typeKeys(composeState(), runes("current draft")...)
	st.Unsent = []string{"previous draft"}
	if got := quitSummary(st); !strings.Contains(got, "discards 2 unsent draft(s)") {
		t.Fatalf("quit should warn about unsent work: %q", got)
	}
}

func TestFleetStatusUsesPlainLanguageWithoutGuessing(t *testing.T) {
	tests := []struct {
		item FleetItem
		want string
	}{
		{FleetItem{Stage: "CONTROL ROOM", GateStage: "release", NeedsYou: true, State: "needs"}, "Review plan"},
		{FleetItem{Stage: "CONTROL ROOM", GateStage: "accept", State: "needs"}, "Review change"},
		{FleetItem{Stage: "VERIFICATION", State: "working"}, "Checking"},
		{FleetItem{Stage: "WORK BAY 1", State: "working"}, "Working"},
		{FleetItem{Stage: "STAGING YARD", State: "waiting", NotStarted: true}, "Queued"},
		{FleetItem{Stage: "STAGING YARD", State: "waiting"}, "Waiting"},
		{FleetItem{Stage: "QUARANTINE", State: "stuck"}, "Blocked"},
		{FleetItem{Stage: "WORK BAY 1", State: "changed"}, "Input changed"},
		{FleetItem{Stage: "VERIFICATION"}, "Unknown"},
	}
	for _, tt := range tests {
		if got := fleetStatus(tt.item); got != tt.want {
			t.Errorf("fleetStatus(%+v) = %q, want %q", tt.item, got, tt.want)
		}
	}
}
