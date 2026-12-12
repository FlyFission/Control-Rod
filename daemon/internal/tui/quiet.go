package tui

import (
	"fmt"
	"strings"
)

// The quiet top line (spec §3.8, Stage B step 8): one line when all is clear, growing to
// show only the lit tiles. The tiles are the canonical four: WAITING ON YOU, STUCK, INPUT
// CHANGED, SCRAM. Audit trips and lane/egress blocks count once in STUCK, with the cause
// on the row.

// Tile is one of the canonical four.
type Tile struct {
	Name   string
	Glyph  string
	Count  int
	Known  bool
	Lit    bool
	Causes []string // STUCK: what made the work stuck
}

const (
	QuietWaiting = iota
	QuietStuck
	QuietChanged
	QuietScram
)

// stuckCauses says why one piece of work is stuck (nil when it is not).
func stuckCauses(it FleetItem) []string {
	var c []string
	switch strings.ToUpper(it.AuditStatus) {
	case "TRIP", "FAILED":
		c = append(c, "audit trip")
	}
	if it.FirewallHeld {
		c = append(c, "held at the firewall")
	}
	if eg := strings.ToUpper(it.EgressSummary); strings.Contains(eg, "BLOCKED") || strings.Contains(eg, "DENIED") {
		c = append(c, "egress blocked")
	}
	if it.State == "stuck" && len(c) == 0 {
		c = append(c, "stuck")
	}
	return c
}

// CanonicalTiles builds the four tiles from a snapshot. A count that was not read is
// unknown, never 0; a counted alarm is shown even when other readings are missing.
func CanonicalTiles(snap PlantSnapshot) [4]Tile {
	a := snap.Annunciator
	t := [4]Tile{
		{Name: "WAITING ON YOU", Glyph: GlyphNeedsYou, Count: a.NeedsYou.Count, Known: a.NeedsYou.Known},
		{Name: "STUCK", Glyph: GlyphTrip},
		{Name: "INPUT CHANGED", Glyph: GlyphInputChanged, Count: a.InputChanged, Known: a.NeedsYou.Known},
		{Name: "SCRAM", Glyph: GlyphTrip, Count: a.Scram.Count, Known: a.Scram.Known || snap.ScramActive},
	}
	seen := map[string]bool{}
	for _, it := range snap.Fleet {
		if c := stuckCauses(it); len(c) > 0 {
			t[QuietStuck].Count++
			for _, x := range c {
				if !seen[x] {
					seen[x] = true
					t[QuietStuck].Causes = append(t[QuietStuck].Causes, x)
				}
			}
		}
	}
	// Rows kept from an expired reading do not make a count known again.
	t[QuietStuck].Known = (a.AuditTrip.Known && a.LaneEgress.Known) || (t[QuietStuck].Count > 0 && !snap.Stale)
	if snap.Unavailable {
		for i := range t {
			t[i].Known, t[i].Count = false, 0
		}
		t[QuietStuck].Causes = nil
	}
	for i := range t {
		t[i].Lit = t[i].Known && t[i].Count > 0
	}
	if snap.Drill {
		// A drill is shown as a drill (in the freshness tag), never as a trip in force.
		t[QuietScram].Lit = false
	}
	if snap.ScramActive && !snap.Drill && !snap.Unavailable {
		t[QuietScram].Lit, t[QuietScram].Known = true, true
		if t[QuietScram].Count == 0 {
			t[QuietScram].Count = 1
		}
	}
	return t
}

// renderQuietStrip is the top of the work list: one line when all is clear.
func renderQuietStrip(state AppState, w int) string {
	p := state.Palette
	snap := state.Snapshot
	tiles := CanonicalTiles(snap)

	project := fallbackText(state.PromptRepoName, fallbackText(snap.SiteName, "Control Rod"))
	parts := []string{p.BoldSlate("CONTROL ROD") + "  " + p.Slate(project)}
	if snap.SampleData {
		parts = append(parts, p.Muted("[SAMPLE DATA]"))
	}
	parts = append(parts, quietFreshness(snap, tiles, p))
	if !snap.Unavailable {
		running := 0
		for _, it := range snap.Fleet {
			if it.State == "working" {
				running++
			}
		}
		parts = append(parts, p.Slate(fmt.Sprintf("%d running", running)))
	}
	// Line 1 holds the core reading; the reserves join it when they fit, or take their own line.
	head := " " + strings.Join(parts, p.Muted(" · "))
	var lines []string
	if !snap.Unavailable {
		res, short := quietReserves(snap, p, false), quietReserves(snap, p, true)
		switch {
		case VisibleWidth(head)+3+VisibleWidth(res) <= w:
			lines = []string{head + p.Muted(" · ") + res}
		case VisibleWidth(head)+3+VisibleWidth(short) <= w:
			lines = []string{head + p.Muted(" · ") + short}
		default:
			lines = []string{head, " " + p.Muted("reserves: ") + res}
		}
	} else {
		lines = []string{head}
	}

	// Only lit tiles, SCRAM first, then anything that could not be read: never a silent
	// all-clear, and never an alarm pushed off the edge (each lit tile keeps its whole name).
	var lit []string
	var unknown []string
	for _, i := range []int{QuietScram, QuietWaiting, QuietStuck, QuietChanged} {
		t := tiles[i]
		switch {
		case t.Lit:
			style := p.BoldAmber
			if i == QuietStuck || i == QuietScram {
				style = p.BoldRed
			}
			if i == QuietChanged {
				style = p.Slate
			}
			label := fmt.Sprintf("%s %s %d", t.Glyph, t.Name, t.Count)
			if i == QuietScram {
				label = GlyphTrip + " SCRAM IN FORCE"
				if snap.Spillage {
					label += " · SPILLAGE"
				}
				if snap.ScramScope != "" {
					label += " · " + snap.ScramScope
				}
			}
			if i == QuietStuck && len(t.Causes) > 0 {
				label += " (" + strings.Join(t.Causes, ", ") + ")"
			}
			if state.Level == Level1Overview && state.L1Focus == i+1 {
				label = "[" + label + "]"
			}
			lit = append(lit, style(TruncatePlain(label, w-2)))
		case !t.Known && !snap.Loading:
			unknown = append(unknown, strings.ToLower(t.Name))
		}
	}
	items := lit
	if len(unknown) > 0 {
		items = append(items, p.Dim(TruncatePlain(GlyphUnknown+" not reported: "+strings.Join(unknown, ", "), w-2)))
	}
	lines = append(lines, packLine(items, w, "   ")...)
	for i := range lines {
		lines[i] = clipStyled(lines[i], w)
	}
	return strings.Join(lines, "\n")
}

// packLine lays styled items left to right, starting a new line rather than clipping one.
func packLine(items []string, w int, sep string) []string {
	var out []string
	cur := ""
	for _, it := range items {
		switch {
		case cur == "":
			cur = " " + it
		case VisibleWidth(cur)+len(sep)+VisibleWidth(it) <= w:
			cur += sep + it
		default:
			out = append(out, cur)
			cur = " " + it
		}
	}
	if cur != "" {
		out = append(out, cur)
	}
	return out
}

func quietFreshness(snap PlantSnapshot, tiles [4]Tile, p Palette) string {
	ts := "—"
	if !snap.AsOf.IsZero() {
		ts = snap.AsOf.UTC().Format("15:04:05") + " UTC"
	}
	switch {
	case snap.Loading:
		return p.Dim(GlyphUnknown + " reading…")
	case snap.SignedOut:
		return p.BoldAmber("not signed in")
	case snap.Unavailable:
		return p.Dim(GlyphUnknown + " offline")
	case snap.Stale:
		return p.Dim(GlyphUnknown + " NOT LIVE · as of " + ts)
	case snap.Drill:
		return p.Drill(GlyphDrill + " drill · " + ts)
	}
	for _, t := range tiles {
		if t.Known {
			return p.Slate("live " + ts)
		}
	}
	return p.Dim("work live · readings not reported · " + ts)
}

// quietReserves: each provider's 5-hour use, or a dash when not reported.
func quietReserves(snap PlantSnapshot, p Palette, short bool) string {
	if len(snap.Reserves) == 0 {
		return p.Muted("reserves —")
	}
	of5h := " of 5h"
	if short {
		of5h = ""
	}
	var out []string
	for _, r := range snap.Reserves {
		switch {
		case r.Window5h != nil && *r.Window5h >= 80:
			out = append(out, p.Slate(fmt.Sprintf("%s %s %.0f%%%s", r.Provider, GlyphNear, *r.Window5h, of5h)))
		case r.Window5h != nil:
			out = append(out, p.Slate(fmt.Sprintf("%s %.0f%%%s", r.Provider, *r.Window5h, of5h)))
		default:
			out = append(out, p.Muted(r.Provider+" —"))
		}
	}
	if short {
		return p.Muted("5h: ") + strings.Join(out, p.Muted(", "))
	}
	return strings.Join(out, p.Muted(", "))
}
