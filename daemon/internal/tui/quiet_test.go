package tui

import (
	"strings"
	"testing"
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
	if !strings.Contains(top, "first observed:") || strings.Contains(top, "first-out") {
		t.Fatalf("the line says first observed, never first-out:\n%s", top)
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
