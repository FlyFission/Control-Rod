package tui

import (
	"strings"
	"testing"
	"time"
)

// A card no agent can start says why, and never that somebody wrote it.
func TestNoAgentCardSaysWhy(t *testing.T) {
	at := time.Date(2026, 12, 21, 1, 0, 0, 0, time.UTC)
	const cause = "No agent is ready to do this. Open Setup to install or sign in to one; it then starts on its own."
	var r Readings
	r.Figures = reading[apiFiguresResponse]{At: at, Val: apiFiguresResponse{NeedsMe: 1, GeneratedAt: at.Format(time.RFC3339), Figures: []apiFigure{
		{ID: "R-1", PackageID: "P-1", Title: "Add a greeting", Role: "author", State: "needs", Place: "your-office", RunStatus: "queued", Cause: cause + "\x1b[2J"},
	}}}
	r.Packages = reading[[]apiPackage]{At: at, Val: []apiPackage{{ID: "P-1", Title: "Add a greeting", Status: "released"}, {ID: "P-2", Title: "Read the plan", Status: "draft"}, {ID: "P-3", Status: "accepted"}}}
	snap := BuildSnapshot("http://127.0.0.1:7300", r, at, time.Minute)
	if len(snap.Fleet) != 2 || snap.Annunciator.NeedsYou.Count != 2 {
		t.Fatalf("want the held card and the draft, both waiting on the person: %d cards, count %d", len(snap.Fleet), snap.Annunciator.NeedsYou.Count)
	}
	p := NewPalette(ColorNone)
	held, draft := snap.Fleet[0], snap.Fleet[1]
	if strings.Contains(held.Cause, "\x1b") {
		t.Fatal("a cause must reach the screen as plain text")
	}
	if got := decisionWhy(held, p); !strings.Contains(got, "No agent is ready") {
		t.Errorf("why: %q", got)
	}
	if got := decisionBlocks(held, p)[0]; !strings.Contains(got, "not started: No agent is ready") {
		t.Errorf("blocks: %q", got)
	}
	if got := decisionChecked(held, p); strings.Contains(got, "wrote it") {
		t.Errorf("checked: %q", got)
	}
	if draft.ID != "P-2" || !draft.NeedsYou || !strings.Contains(decisionWhy(draft, p), "release it") {
		t.Errorf("a draft waits for its release: %+v", draft)
	}
}
