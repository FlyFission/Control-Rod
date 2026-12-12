package tui

import (
	"os"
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
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 'c'})
	if out := Render(st); !strings.Contains(out, "CR-INV") || !strings.Contains(out, "CONTROLS IN CR-INV") {
		t.Fatalf("c shows the families and controls:\n%s", out)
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
