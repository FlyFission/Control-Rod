package tui

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// A draft waiting to be released reads back what it heard, its plan and what to confirm, in place
// of a change it does not have yet (three-way communication).
func TestL3ReleaseShowsReadBack(t *testing.T) {
	snap := DemoSnapshot(fixedTime())
	snap.Fleet[0].GateStage = "release"
	snap.Fleet[0].DiffPreview = nil
	snap.Fleet[0].ReadBack = ReadBack{
		Heard:   "Make the export button work in Safari.",
		Plan:    []string{"Find why the click does nothing", "Fix it", "Add a test", "Note it in the changelog"},
		Confirm: []string{"I will leave the Chrome path unchanged."},
	}
	state := NewAppState(snap, NewPalette(ColorTrue))
	state.Level = Level3Decision
	state.ReviewOpenedAt = fixedTime().Add(-5 * time.Second)
	state.Now = fixedTime()
	out := StripANSI(Render(state))
	for _, want := range []string{
		"I HEARD", "Make the export button work in Safari.",
		"MY PLAN", "1. Find why the click does nothing", "3. Add a test", "… 1 more in the app",
		"CONFIRM", "I will leave the Chrome path unchanged.",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("read-back missing %q:\n%s", want, out)
		}
	}
	if strings.Contains(out, "WHAT CHANGED") || strings.Contains(out, "4. Note it") {
		t.Errorf("read-back shows the change row or too many steps:\n%s", out)
	}
}

// Past release, the card shows the change as before; an empty read-back never hides it.
func TestL3ReadBackOnlyAtRelease(t *testing.T) {
	snap := DemoSnapshot(fixedTime())
	snap.Fleet[0].GateStage = "accept"
	snap.Fleet[0].ReadBack = ReadBack{Heard: "Something"}
	state := NewAppState(snap, NewPalette(ColorTrue))
	state.Level = Level3Decision
	state.Now = fixedTime()
	if out := StripANSI(Render(state)); !strings.Contains(out, "WHAT CHANGED") || strings.Contains(out, "I HEARD") {
		t.Errorf("accept gate should show the change, not the read-back:\n%s", out)
	}
	snap.Fleet[0].GateStage = "release"
	snap.Fleet[0].ReadBack = ReadBack{}
	state = NewAppState(snap, NewPalette(ColorTrue))
	state.Level = Level3Decision
	state.Now = fixedTime()
	if out := StripANSI(Render(state)); !strings.Contains(out, "WHAT CHANGED") {
		t.Errorf("an empty read-back should leave the change row:\n%s", out)
	}
}

// The package list's draft words become the read-back; only assumptions to confirm are listed.
func TestPackageReadBackFromJSON(t *testing.T) {
	var pkg apiPackage
	raw := `{"id":"WP-1","objective":" Fix it ","acceptance_criteria":["a","  ","b"],
	  "assumptions":[{"statement":"Keep X","requires_confirmation":true},{"statement":"Known Y","requires_confirmation":false}]}`
	if err := json.Unmarshal([]byte(raw), &pkg); err != nil {
		t.Fatal(err)
	}
	r := pkg.readBack()
	if r.Heard != "Fix it" || len(r.Plan) != 2 || len(r.Confirm) != 1 || r.Confirm[0] != "Keep X" {
		t.Fatalf("read-back = %+v", r)
	}
	if (ReadBack{}).Empty() != true || r.Empty() {
		t.Fatal("Empty is wrong")
	}
}
