package tui

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/flyfission/control-rod/daemon/internal/governance"
	"github.com/flyfission/control-rod/daemon/internal/runner"
)

// The audit level answers plain questions first; v and x do the real thing.
func TestAuditLevelPlainQuestions(t *testing.T) {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.PromptMode, st.Width, st.Level = false, 120, Level4Governance
	out := Render(st)
	for _, want := range []string{"CAN I CHECK IT?", "v checks the flight record", "THE APP'S RECORD", "intact · last seal #48",
		"WHAT'S MISSING", "2 with no evidence (CR-LOG, CR-SEP)", "HUMAN OVERSIGHT", "AUDIT BUNDLE"} {
		if !strings.Contains(out, want) {
			t.Fatalf("missing %q:\n%s", want, out)
		}
	}
	if strings.Contains(out, "CR-INV ") {
		t.Fatal("the control codes wait behind c")
	}
	st, act := Update(st, KeyEvent{Kind: KeyRune, Rune: 'v'})
	if act.Kind != ActionVerifyChain || !st.Audit.Running {
		t.Fatal("v checks the record")
	}
	if _, act2 := Update(st, KeyEvent{Kind: KeyRune, Rune: 'v'}); act2.Kind != ActionNone {
		t.Fatal("a second v waits for the first")
	}
	st.Audit = AuditCheck{Done: true, Valid: true, Anchored: true, Events: 12, At: fixedTime()}
	if out := Render(st); !strings.Contains(out, "it checks out: 12 entries, chain intact") {
		t.Fatalf("the result is said plainly:\n%s", out)
	}
	st.Audit = AuditCheck{Done: true, Problem: "hash mismatch (line 4)"}
	if out := Render(st); !strings.Contains(out, "does not check out: hash mismatch (line 4)") {
		t.Fatalf("a broken record is said:\n%s", out)
	}
	st, _ = Update(st, KeyEvent{Kind: KeyTab})
	if out := Render(st); !strings.Contains(out, "CR-INV") || strings.Contains(out, "CONTROLS IN") {
		t.Fatalf("Tab shows the families:\n%s", out)
	}
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 'j'})
	st, _ = Update(st, KeyEvent{Kind: KeyEnter})
	if out := Render(st); !strings.Contains(out, "CONTROLS IN CR-CON") {
		t.Fatalf("Enter opens the picked family's controls and evidence:\n%s", out)
	}
	st, _ = Update(st, KeyEvent{Kind: KeyEsc})
	if !st.L4Controls || st.L4Family {
		t.Fatal("Esc goes back to the families")
	}
	st, _ = Update(st, KeyEvent{Kind: KeyEsc})
	st, _ = Update(st, KeyEvent{Kind: KeyEsc})
	if st.Level != Level2Fleet {
		t.Fatal("Esc closes controls, then goes back")
	}
	s := DemoSnapshot(fixedTime())
	s.ChainKnown, s.GovernanceRows = false, nil
	st = NewAppState(s, NewPalette(ColorNone))
	st.Width, st.Level = 120, Level4Governance
	if out := Render(st); strings.Count(out, "not reported") < 2 {
		t.Fatalf("unread readings say so:\n%s", out)
	}
}

func TestVerifyLocalRecord(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CONTROLROD_HOME", home)
	if c := VerifyLocalRecord(fixedTime()); !c.Done || !c.NoLog {
		t.Fatalf("no record yet: %+v", c)
	}
	path := runner.FlightLogPath(home)
	fr, err := governance.OpenFlightRecorder(governance.FlightRecorderConfig{Path: path, PrivacyMode: governance.PrivacyMetadataOnly})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		if _, err := fr.Append(governance.FlightEvent{SessionID: "s", Actor: "a", Runtime: "claude", Kind: governance.EventSessionStart}); err != nil {
			t.Fatal(err)
		}
	}
	if c := VerifyLocalRecord(fixedTime()); !c.Valid || c.Events != 3 || c.Problem != "" {
		t.Fatalf("an intact record checks out: %+v", c)
	}
	b, _ := os.ReadFile(path)
	_ = os.WriteFile(path, []byte(strings.Replace(string(b), "claude", "codex!", 1)), 0o600)
	if c := VerifyLocalRecord(fixedTime()); c.Valid || c.Problem == "" {
		t.Fatalf("a changed record does not: %+v", c)
	}
}

// e offers the two exports, starting on this machine's bundle; Esc cancels.
func TestAuditExportChoices(t *testing.T) {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.PromptMode, st.Width, st.Height, st.Level = false, 80, 24, Level4Governance
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 'e'})
	out := Render(st)
	if !strings.Contains(out, "> An audit bundle from this machine") || !strings.Contains(out, "signed window bundle in the app") {
		t.Fatalf("e shows the export choices:\n%s", out)
	}
	if _, act := Update(st, KeyEvent{Kind: KeyEsc}); act.Kind != ActionNone {
		t.Fatal("Esc cancels")
	}
	st2, act := Update(st, KeyEvent{Kind: KeyEnter})
	if act.Kind != ActionExportAuditBundle || !st2.Export.Running {
		t.Fatal("Enter on the first writes the bundle")
	}
	st, _ = Update(st, KeyEvent{Kind: KeyDown})
	if _, act := Update(st, KeyEvent{Kind: KeyEnter}); act.Kind != ActionOpenApp || act.Path != "/records" {
		t.Fatal("the second opens the app's record page")
	}
	// A bundle written with a warning keeps its folder.
	st.L4Export, st.Export = 0, AuditExport{Done: true, Dir: "/x/b", Err: "chain broken"}
	if out := Render(st); !strings.Contains(out, "written to /x/b, with a warning: chain broken") {
		t.Fatalf("a written bundle with a failure keeps its folder:\n%s", out)
	}
}

// Everything at 80x24 sits inside the frame, the table's TOTAL included, and a long
// family scrolls inside a bounded view.
func TestAuditFitsEightyByTwentyFour(t *testing.T) {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.PromptMode, st.Width, st.Height, st.Level = false, 80, 24, Level4Governance
	st, _ = Update(st, KeyEvent{Kind: KeyTab})
	for _, l := range strings.Split(strings.TrimRight(Render(st), "\n"), "\n") {
		if VisibleWidth(l) > 80 {
			t.Fatalf("a line is wider than 80: %q", l)
		}
	}
	if out := Render(st); !strings.Contains(out, "TOTAL") {
		t.Fatalf("the TOTAL column fits:\n%s", out)
	}
	s := st.Snapshot
	fam := s.GovernanceRows[0]
	fam.Controls = nil
	for i := 0; i < 30; i++ {
		fam.Controls = append(fam.Controls, GovernanceControl{ID: "CR-X-" + string(rune('A'+i%26)), Title: "a control", Status: CRGOPartial, Evidence: strings.Repeat("evidence words ", 12)})
	}
	s.GovernanceRows = append([]GovernanceFamilyRow{fam}, s.GovernanceRows[1:]...)
	st.Snapshot = s
	st.Height = 40
	st, _ = Update(st, KeyEvent{Kind: KeyEnter})
	out := Render(st)
	if n := strings.Count(out, "\n"); n > 40 {
		t.Fatalf("the family view stays in the window (%d lines):\n%s", n, out)
	}
	if !strings.Contains(out, "j/k scroll") || !strings.Contains(out, "lines 1-") {
		t.Fatalf("a long family says it scrolls:\n%s", out)
	}
	for i := 0; i < 200; i++ {
		st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 'j'})
	}
	if st.L4Scroll != l4MaxScroll(st) {
		t.Fatalf("scroll stops at the end: %d vs %d", st.L4Scroll, l4MaxScroll(st))
	}
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 'k'})
	if st.L4Scroll != l4MaxScroll(st)-1 {
		t.Fatal("k comes back at once")
	}
}

// A catalog read without the live matrix never reads as evidence.
func TestAuditCatalogOnlyIsNotReported(t *testing.T) {
	s := DemoSnapshot(fixedTime())
	s.MatrixKnown = false
	st := NewAppState(s, NewPalette(ColorNone))
	st.PromptMode, st.Width, st.Level = false, 120, Level4Governance
	out := Render(st)
	if !strings.Contains(out, "WHAT'S MISSING   ? not reported") && !strings.Contains(out, "not reported") {
		t.Fatalf("the missing row says not reported:\n%s", out)
	}
	st, _ = Update(st, KeyEvent{Kind: KeyTab})
	if out := Render(st); !strings.Contains(out, "live matrix is not reported") {
		t.Fatalf("the families say they are the catalog:\n%s", out)
	}
}

// A head file with no log is a missing record, not a fresh machine.
func TestVerifyLocalRecordMissingLog(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CONTROLROD_HOME", home)
	path := runner.FlightLogPath(home)
	_ = os.MkdirAll(filepath.Dir(path), 0o700)
	_ = os.WriteFile(path+".head", []byte("x"), 0o600)
	if c := VerifyLocalRecord(fixedTime()); c.NoLog || c.Problem == "" {
		t.Fatalf("a missing log with a head file is a problem: %+v", c)
	}
}

// When a box squeezes the room, the "more here" note sits inside the border it cuts.
func TestSqueezeNoteStaysInsideTheBorder(t *testing.T) {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.Width, st.Height = 80, 20
	st, _ = Update(st, KeyEvent{Kind: KeyF1})
	for _, l := range strings.Split(Render(st), "\n") {
		if strings.Contains(l, "more here") && (!strings.HasPrefix(l, "│") || !strings.HasSuffix(l, "│") || VisibleWidth(l) != 80) {
			t.Fatalf("the note is drawn outside the border: %q", l)
		}
	}
}

// A long status never runs into the control's name.
func TestAuditControlStatusKeepsASpace(t *testing.T) {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.PromptMode, st.Width, st.Height, st.Level = false, 80, 40, Level4Governance
	st, _ = Update(st, KeyEvent{Kind: KeyTab})
	for i := 0; i < 3; i++ {
		st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 'j'})
	}
	st, _ = Update(st, KeyEvent{Kind: KeyEnter})
	if out := Render(st); strings.Contains(out, "organizationalQ") || !strings.Contains(out, "yours-organizational ") {
		t.Fatalf("status and name run together:\n%s", out)
	}
}
