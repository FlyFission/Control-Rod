package tui

import (
	"strings"
	"sync"
	"testing"
	"time"
)

// All clear: the top is one line with real values. Something lit: only the lit tiles show.
func TestQuietTopLine(t *testing.T) {
	st := NewAppState(nominalSnapshot(), NewPalette(ColorNone))
	top := strings.SplitN(Render(st), "┌", 2)[0]
	if n := strings.Count(top, "\n"); n != 1 {
		t.Fatalf("all clear is one line, got %d:\n%s", n, top)
	}
	for _, want := range []string{"CONTROL ROD", "live 14:32:08 UTC", "running", "of 5h"} {
		if !strings.Contains(top, want) {
			t.Fatalf("missing %q in %q", want, top)
		}
	}
	st = NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	top = strings.SplitN(Render(st), "┌", 2)[0]
	if !strings.Contains(top, "WAITING ON YOU 2") || !strings.Contains(top, "STUCK 1 (audit trip") || strings.Contains(top, "INPUT CHANGED 0") {
		t.Fatalf("only lit tiles show, with the cause on STUCK:\n%s", top)
	}
	if strings.Contains(top, "first observed") || strings.Contains(top, "first-out") {
		t.Fatalf("no alarm order is claimed from a reading that cannot prove it:\n%s", top)
	}
	// Nothing lit but unread: said plainly, never a silent all clear.
	s := nominalSnapshot()
	s.Annunciator.Scram.Known = false
	st = NewAppState(s, NewPalette(ColorNone))
	top = strings.SplitN(Render(st), "┌", 2)[0]
	if !strings.Contains(top, "not reported: scram") {
		t.Fatalf("an unread SCRAM state must be said:\n%s", top)
	}
}

// On L1, w s i ! focus the four tiles; Enter goes to that work; ! never trips.
func TestL1TileFocus(t *testing.T) {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.PromptMode = false
	st, act := Update(st, KeyEvent{Kind: KeyRune, Rune: '!'})
	if st.Level != Level1Overview || st.L1Focus != QuietScram+1 || act.Kind != ActionNone || st.ScramConfirm {
		t.Fatal("! focuses the SCRAM tile and nothing more")
	}
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 's'})
	if out := Render(st); !strings.Contains(out, "[ STUCK ]") || !strings.Contains(out, "Rotate webhook signing key") {
		t.Fatalf("STUCK focus lists the stuck work:\n%s", out)
	}
	st, _ = Update(st, KeyEvent{Kind: KeyEnter})
	if st.Level != Level2Fleet || !strings.Contains(selSummary(st), "Rotate webhook") {
		t.Fatalf("Enter goes to the stuck work, got level %v selected %s", st.Level, st.SelectedID)
	}
}

func selSummary(st AppState) string {
	it, _ := st.SelectedFleetItem()
	return it.Summary
}

// SCRAM is never pushed off the edge: it comes first and every line fits the width.
func TestNarrowTopLineKeepsScram(t *testing.T) {
	s := DemoSnapshot(fixedTime())
	s.ScramActive, s.ScramScope = true, "organization"
	for i := range s.Fleet {
		s.Fleet[i].AuditStatus, s.Fleet[i].FirewallHeld, s.Fleet[i].EgressSummary = "TRIP", true, "BLOCKED"
	}
	st := NewAppState(s, NewPalette(ColorNone))
	st.Width = 80
	top := strings.SplitN(Render(st), "┌", 2)[0]
	if !strings.Contains(top, "SCRAM IN FORCE") || !strings.Contains(top, "reserves") {
		t.Fatalf("SCRAM and reserves stay in view:\n%s", top)
	}
	for _, l := range strings.Split(top, "\n") {
		if VisibleWidth(l) > 80 {
			t.Fatalf("line wider than the window: %q", l)
		}
	}
}

// A drill is a drill, and rows kept from an expired reading do not make STUCK known.
func TestDrillAndStaleStuck(t *testing.T) {
	s := DemoSnapshot(fixedTime())
	s.Drill = true
	s.Annunciator.Scram.Count, s.Annunciator.Scram.Known = 1, true
	if CanonicalTiles(s)[QuietScram].Lit {
		t.Fatal("a drill never lights SCRAM IN FORCE")
	}
	s = DemoSnapshot(fixedTime())
	s.Stale = true
	s.Annunciator.AuditTrip.Known, s.Annunciator.LaneEgress.Known = false, false
	if tl := CanonicalTiles(s)[QuietStuck]; tl.Known || tl.Lit {
		t.Fatalf("expired STUCK reads unknown, got %+v", tl)
	}
}

// The decision card: each detail is one key away, scrolls in place, and fits the window.
func TestDecisionCardDetails(t *testing.T) {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.PromptMode, st.Width, st.Height = false, 100, 20
	st.Snapshot.Fleet[0].DiffPreview = nil
	for i := 0; i < 40; i++ {
		st.Snapshot.Fleet[0].DiffPreview = append(st.Snapshot.Fleet[0].DiffPreview, "+ line "+strings.Repeat("x", i%3))
	}
	st, _ = Update(st, KeyEvent{Kind: KeyEnter})
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 'd'})
	out := Render(st)
	if !strings.Contains(out, "THE CHANGE") || !strings.Contains(out, "of 40") || strings.Count(out, "\n") > 20 {
		t.Fatalf("the change opens in place, scrolls and fits:\n%s", out)
	}
	for i := 0; i < 100; i++ {
		st, _ = Update(st, KeyEvent{Kind: KeyDown})
	}
	if !strings.Contains(Render(st), "of 40") || !strings.Contains(Render(st), "–40 of 40") {
		t.Fatalf("scrolling stops at the end:\n%s", Render(st))
	}
	st, _ = Update(st, KeyEvent{Kind: KeyTab})
	if st.L3Pane != "evidence" {
		t.Fatalf("Tab goes to the next detail, got %q", st.L3Pane)
	}
	st, _ = Update(st, KeyEvent{Kind: KeyEsc})
	st, _ = Update(st, KeyEvent{Kind: KeyEsc})
	if st.Level != Level2Fleet {
		t.Fatal("Esc closes the detail, then goes back")
	}
}

func TestDecisionScrollComesBackAtOnce(t *testing.T) {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.PromptMode, st.Width, st.Height = false, 100, 24
	st.Snapshot.Fleet[0].DiffPreview = make([]string, 40)
	st, _ = Update(st, KeyEvent{Kind: KeyEnter})
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 'd'})
	for i := 0; i < 100; i++ {
		st, _ = Update(st, KeyEvent{Kind: KeyDown})
	}
	before := Render(st)
	st, _ = Update(st, KeyEvent{Kind: KeyUp})
	if Render(st) == before {
		t.Fatal("one Up moves the view at once after scrolling to the end")
	}
}

func TestDecisionCardFitsTheWidth(t *testing.T) {
	for _, w := range []int{80, 100, 160} {
		st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
		st.PromptMode, st.Width = false, w
		st, _ = Update(st, KeyEvent{Kind: KeyEnter})
		st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 'e'})
		for _, l := range strings.Split(Render(st), "\n") {
			if VisibleWidth(l) > w {
				t.Fatalf("width %d: line is %d wide: %q", w, VisibleWidth(l), l)
			}
		}
	}
}

func TestEveryLevelFitsTheWidth(t *testing.T) {
	for _, lv := range []ViewLevel{Level1Overview, Level2Fleet, Level3Decision, Level4Governance} {
		for _, w := range []int{80, 100, 140} {
			st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
			st.PromptMode, st.Width, st.Level = false, w, lv
			for _, l := range strings.Split(Render(st), "\n") {
				if VisibleWidth(l) > w {
					t.Errorf("level %v width %d: line is %d wide: %q", lv, w, VisibleWidth(l), l)
				}
			}
		}
	}
}

// "Nothing blocks it" only when every reading is in; a checker without a verdict is named as
// the checker, not as having checked; long lines wrap instead of being cut.
func TestDecisionCardHonesty(t *testing.T) {
	p := NewPalette(ColorNone)
	it := FleetItem{FirewallKnown: true, Runtime: "claude", CheckerRuntime: "codex"}
	if got := decisionBlocks(it, p)[0]; !strings.Contains(got, "not reported yet: checks, blind check") {
		t.Fatalf("unread checks are said, got %q", got)
	}
	if got := decisionChecked(it, p); !strings.Contains(got, "codex is its checker · no verdict recorded yet") {
		t.Fatalf("got %q", got)
	}
	it.BlindVerdict = "HOLD for review"
	if got := decisionBlocks(it, p)[0]; !strings.Contains(got, "on hold") {
		t.Fatalf("a held blind check blocks, got %q", got)
	}
	it.DiffPreview = []string{"+ " + strings.Repeat("long ", 60) + "END"}
	body := paneBody(it, "diff", p, 60)
	if len(body) < 2 || !strings.Contains(strings.Join(body, ""), "END") {
		t.Fatalf("a long line wraps and ends in view: %q", body)
	}
}

func TestDecisionDetailRoomInAShortWindow(t *testing.T) {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.PromptMode, st.Width, st.Height = false, 80, 20
	it := &st.Snapshot.Fleet[1]
	for i := 0; i < 8; i++ {
		it.Checks = append(it.Checks, DeterministicCheck{Name: "c" + string(rune('a'+i)), Known: true, Detail: "broke"})
	}
	it.DiffPreview = nil
	for i := 0; i < 30; i++ {
		it.DiffPreview = append(it.DiffPreview, "+ row "+string(rune('A'+i)))
	}
	st.SelectedID = it.ID
	st, _ = Update(st, KeyEvent{Kind: KeyEnter})
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 'd'})
	for i := 0; i < 50; i++ {
		st, _ = Update(st, KeyEvent{Kind: KeyDown})
	}
	out := Render(st)
	if strings.Count(out, "\n") > 20 || !strings.Contains(out, "+ row ^") || strings.Contains(out, "more here") {
		t.Fatalf("the detail fits and reaches its last line:\n%s", out)
	}
}

func TestBlindVerdictRound2(t *testing.T) {
	p := NewPalette(ColorNone)
	it := FleetItem{FirewallKnown: true, Checks: []DeterministicCheck{{Name: "x", Known: true, Passed: true}}, BlindVerdict: "NOT PASSED yet"}
	if got := decisionBlocks(it, p)[0]; strings.Contains(got, "nothing blocks it") && !strings.Contains(got, "not reported") {
		t.Fatalf("NOT PASSED is no pass: %q", got)
	}
	it.BlindVerdict = "PASS (blind cross-vendor)"
	if got := decisionBlocks(it, p)[0]; !strings.Contains(got, "nothing blocks it") || strings.Contains(got, "not reported") {
		t.Fatalf("PASS passes: %q", got)
	}
	it.BlindVerdict = "HOLD " + strings.Repeat("reason ", 40) + "TAIL"
	if !strings.Contains(strings.Join(paneBody(it, "evidence", p, 70), " "), "TAIL") {
		t.Fatal("the whole verdict is in the evidence")
	}
}

func TestScrollUpAfterGrowingTheWindow(t *testing.T) {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.PromptMode, st.Width, st.Height = false, 100, 20
	st.Snapshot.Fleet[0].DiffPreview = make([]string, 40)
	st, _ = Update(st, KeyEvent{Kind: KeyEnter})
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 'd'})
	for i := 0; i < 60; i++ {
		st, _ = Update(st, KeyEvent{Kind: KeyDown})
	}
	st.Height = 40
	before := Render(st)
	st, _ = Update(st, KeyEvent{Kind: KeyUp})
	if Render(st) == before {
		t.Fatal("Up moves at once after the window grew")
	}
}

func TestFramedTopLineAndEscape(t *testing.T) {
	s := &Session{What: "claude", Where: "app"}
	if l := FramedTopLine(s, Attention{Known: true}, 60); !strings.HasPrefix(l, " CONTROL ROD ▸ claude in app · Ctrl+] room") || VisibleWidth(l) != 60 {
		t.Fatalf("%q", l)
	}
	if l := FramedTopLine(s, Attention{Scram: true, NeedsYou: 3, Known: true}, 80); !strings.Contains(l, "■ SCRAM") || strings.Contains(l, "need you") {
		t.Fatalf("SCRAM comes first: %q", l)
	}
	if l := FramedTopLine(s, Attention{NeedsYou: 3}, 80); strings.Contains(l, "need you") {
		t.Fatalf("an unread reading says nothing: %q", l)
	}
	if l := FramedTopLine(s, Attention{Known: true}, 20); VisibleWidth(l) != 20 {
		t.Fatalf("fits: %q", l)
	}
	a, b, ok := splitAtEscape([]byte("ls\x1dq"))
	if string(a) != "ls" || string(b) != "q" || !ok {
		t.Fatal("Ctrl+] splits session keys from room keys")
	}
	if _, _, ok := splitAtEscape([]byte("vim\r")); ok {
		t.Fatal("no Ctrl+], all to the session")
	}
}

// The room says a session is still running, and Ctrl+] goes back to it.
func TestRoomKnowsTheSession(t *testing.T) {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.Width, st.Height = 100, 30
	if _, act := Update(st, KeyEvent{Kind: KeyCtrl, Rune: ']'}); act.Kind == ActionResumeSession {
		t.Fatal("no session, nothing to go back to")
	}
	st.SessionLabel = "shell in app"
	if out := Render(st); !strings.Contains(out, "Ctrl+] back to shell in app") {
		t.Fatalf("the footer says how to go back:\n%s", out)
	}
	if _, act := Update(st, KeyEvent{Kind: KeyCtrl, Rune: ']'}); act.Kind != ActionResumeSession {
		t.Fatal("Ctrl+] goes back")
	}
	st.QuitConfirm = true
	if out := Render(st); !strings.Contains(out, "Your shell in app ends with this screen") {
		t.Fatalf("quitting says the session ends:\n%s", out)
	}
	if _, act := Update(st, KeyEvent{Kind: KeyCtrl, Rune: ']'}); act.Kind == ActionResumeSession {
		t.Fatal("an open box takes the key first")
	}
}

// The program's mode requests are passed on while it has the window, and undone on the way out.
func TestSessionModesFollowTheProgram(t *testing.T) {
	m := &modeTracker{}
	if m.escape(false) != "" {
		t.Fatal("nothing asked, nothing sent")
	}
	m.scan([]byte("hi\x1b[?20"))
	m.scan([]byte("04h\x1b[?1;1006h"))
	if e := m.escape(false); e != "\x1b[?1h\x1b[?1006h\x1b[?2004h" {
		t.Fatalf("on: %q", e)
	}
	if e := m.escape(true); e != "\x1b[?1l\x1b[?1006l\x1b[?2004l" {
		t.Fatalf("off on the way out: %q", e)
	}
	m.scan([]byte("\x1b[?2004l"))
	if e := m.escape(false); e != "\x1b[?1h\x1b[?1006h\x1b[?2004l" {
		t.Fatalf("turned off by the program: %q", e)
	}
	m.scan([]byte("\x1b[?25l\x1b[?1049h"))
	if e := m.escape(false); strings.Contains(e, "25") || strings.Contains(e, "1049") {
		t.Fatalf("only the input modes pass: %q", e)
	}
}

type blockedWriter struct{ release chan struct{} }

func (w blockedWriter) Write(b []byte) (int, error) { <-w.release; return len(b), nil }

// Keys never wait on a program that stopped reading.
func TestTypingNeverBlocks(t *testing.T) {
	w := blockedWriter{make(chan struct{})}
	defer close(w.release)
	q := newInputQueue(w)
	defer q.close()
	done := make(chan struct{})
	go func() {
		for i := 0; i < 100; i++ {
			q.put(make([]byte, 1<<20))
		}
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("a big paste blocked the room")
	}
}

// Clicks land where the program drew: one row up, and none from the top line.
func TestMouseShiftsPastTheTopLine(t *testing.T) {
	if got := string(shiftMouse([]byte("a\x1b[<0;10;5Mb\x1b[<0;3;1m"))); got != "a\x1b[<0;10;4Mb" {
		t.Fatalf("SGR: %q", got)
	}
	if got := shiftMouse([]byte{0x1b, '[', 'M', 32, 40, 37}); string(got) != string([]byte{0x1b, '[', 'M', 32, 40, 36}) {
		t.Fatalf("classic: %q", got)
	}
	if got := shiftMouse([]byte{0x1b, '[', 'M', 32, 40, 33}); len(got) != 0 {
		t.Fatalf("a click on the top line goes nowhere: %q", got)
	}
}

// A paste cut short at the cap still ends.
func TestCutPasteStillEnds(t *testing.T) {
	q := &inputQueue{}
	q.cond = sync.NewCond(&q.mu)
	q.buf = make([]byte, maxQueued)
	q.put([]byte("more paste\x1b[201~"))
	if !strings.HasSuffix(string(q.buf), "\x1b[201~") || len(q.buf) != maxQueued+6 {
		t.Fatal("the end marker is kept")
	}
}

// A stray key typed into the task box (q meant to quit) never becomes a card.
func TestStrayKeyIsNotATask(t *testing.T) {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.Width, st.Height, st.PromptMode = 120, 40, true
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 'q'})
	st, act := Update(st, KeyEvent{Kind: KeyEnter})
	// Cleared, so it never lands in front of the next task.
	if act.Kind != ActionNone || st.PromptBuffer != "" || !strings.Contains(st.StatusToast, "too short for a task") {
		t.Fatalf("%+v %q %q", act, st.PromptBuffer, st.StatusToast)
	}
	for _, r := range "quit the bug" {
		st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: r})
	}
	if _, act := Update(st, KeyEvent{Kind: KeyEnter}); act.Kind != ActionDispatchPrompt || act.PromptText != "quit the bug" {
		t.Fatalf("a real task still goes: %+v", act)
	}
}
