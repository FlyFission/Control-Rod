package tui

import (
	"fmt"
	"math"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const (
	minRenderWidth  = 80
	maxRenderWidth  = 220
	minRenderHeight = 20
)

// Render converts AppState into a complete, deterministic ISA-101 Control Room
// frame string. It performs zero I/O and is safe for snapshot/golden testing.
//
// A frame fits the window: Height (0 = no limit) bounds the lines, the work list scrolls
// to keep the selection in view, and a window too small to draw honestly gets a card that
// says so instead of clipped instruments.
// tooSmall: the window cannot hold the room, so the size card shows and keys wait.
func tooSmall(state AppState) bool {
	return (state.Width > 0 && state.Width < minRenderWidth) || (state.Height > 0 && state.Height < minRenderHeight)
}

func Render(state AppState) string {
	if tooSmall(state) {
		return renderTooSmall(state)
	}
	if state.Destination == Chat {
		return renderChat(state)
	}
	body, box := renderFrameParts(state)
	frame := joinFrame(body, box)
	if state.Height <= 0 {
		return frame
	}
	n := strings.Count(frame, "\n")
	if over := n - state.Height; over > 0 {
		if state.Level == Level2Fleet {
			rows, _ := state.VisibleRows()
			state.rowBudget = max(1, len(rows)-over)
			body, box = renderFrameParts(state)
			frame = joinFrame(body, box)
			n = strings.Count(frame, "\n")
		}
	}
	if n > state.Height {
		// Still too tall. A box (SCRAM, quit, help, history, a toast) always stays in view:
		// what is behind it gives way, and says so.
		boxLines := splitLines(box)
		if len(boxLines) > state.Height-1 {
			boxLines = append(boxLines[:state.Height-2], state.Palette.Muted(" … more in this box: make the window taller"))
		}
		// The body gives way in its middle: its top (the readings) and its last lines (the
		// prompt and the keys that work now) stay, so nothing you type goes somewhere unseen.
		keep := max(0, state.Height-len(boxLines)-1)
		bodyLines := splitLines(body)
		if keep < len(bodyLines) {
			tail := min(3, keep/2)
			cut := state.Palette.Muted(" … more here: make the window taller")
			// Inside a box, the note stays inside its border.
			if next := StripANSI(bodyLines[len(bodyLines)-tail-1+min(1, tail)]); strings.HasPrefix(next, "│") && VisibleWidth(next) > 2 {
				cut = frameRow("│", state.Palette.Linework, cut, VisibleWidth(next)-2)
			}
			bodyLines = append(append(append([]string{}, bodyLines[:keep-tail]...), cut), bodyLines[len(bodyLines)-tail:]...)
		}
		frame = strings.Join(append(bodyLines, boxLines...), "\n") + "\n"
	}
	return frame
}

// renderTooSmall is the whole frame when the window cannot hold the room.
func renderTooSmall(state AppState) string {
	p := state.Palette
	msg := []string{
		"Control Rod needs a window of at least " + strconv.Itoa(minRenderWidth) + " × " + strconv.Itoa(minRenderHeight) + ".",
		"This one is " + strconv.Itoa(state.Width) + " × " + strconv.Itoa(state.Height) + ". Make it bigger to see the room.",
	}
	switch {
	case state.QuitConfirm:
		msg = append(msg, "Quit? Enter quits · Esc stays")
	case state.ScramConfirm:
		msg = append(msg, "SCRAM box open: make the window bigger to choose. Esc closes it.")
	default:
		msg = append(msg, "Keys wait until it fits. F2 opens SCRAM · q quits.")
	}
	var b strings.Builder
	for _, m := range msg {
		b.WriteString(p.Slate(TruncatePlain(m, max(10, state.Width-1))) + "\n")
	}
	return b.String()
}

func renderFrame(state AppState) string {
	body, box := renderFrameParts(state)
	return joinFrame(body, box)
}

func joinFrame(body, box string) string {
	if box == "" {
		return body + "\n"
	}
	return body + "\n" + box + "\n"
}

func splitLines(s string) []string {
	if s == "" {
		return nil
	}
	return strings.Split(s, "\n")
}

// renderFrameParts is the level (body) and anything drawn over it (box): an open overlay
// and the toast.
func renderFrameParts(state AppState) (string, string) {
	w := state.Width
	if w < minRenderWidth {
		w = minRenderWidth
	}
	if w > maxRenderWidth {
		w = maxRenderWidth
	}

	var sections []string
	switch state.Level {
	case Level1Overview:
		sections = append(sections, renderL1Strip(state, w, true))
		sections = append(sections, renderL1Detail(state, w))
	case Level2Fleet:
		sections = append(sections, renderQuietStrip(state, w))
		sections = append(sections, renderL2Fleet(state, w))
	case Level3Decision:
		sections = append(sections, renderL3Decision(state, w))
	case Level4Governance:
		sections = append(sections, renderL4Governance(state, w))
	default:
		sections = append(sections, renderQuietStrip(state, w))
		sections = append(sections, renderL2Fleet(state, w))
	}

	var box []string
	switch {
	case state.ScramConfirm:
		box = append(box, renderScramConfirm(state, w))
	case state.QuitConfirm:
		box = append(box, renderQuitConfirm(state, w))
	case state.Help:
		box = append(box, renderHelp(state, w))
	case state.CommandLine != "":
		box = append(box, commandHint(state, w))
	case state.chatDialogVisible():
		box = append(box, renderChatDialog(state, w))
	case state.SetupHold:
		box = append(box, renderSetupHold(state, w))

	case state.Hist.Open:
		box = append(box, renderHistory(state, w))
	case state.ReturnNote.ID != "":
		box = append(box, renderReturnNote(state, w))
	}
	if state.Chat.Busy {
		box = append(box, " Chat · "+chatStage(state.Chat)+" · Ctrl+C Stop")
	}
	if state.ScramPending != "" {
		box = append(box, state.ScramPending)
	}
	if strings.TrimSpace(state.StatusToast) != "" {
		box = append(box, renderToast(state, w))
	}
	return strings.Join(sections, "\n"), strings.Join(box, "\n")
}

// ---------------------------------------------------------------------------
// L1 — Machined Annunciator Bar + Rod Gauge + Reserve Meters
// ---------------------------------------------------------------------------

func renderL1Strip(state AppState, w int, expanded bool) string {
	p := state.Palette
	snap := state.Snapshot
	inner := w - 2

	isTripBorder := snap.ScramActive && !snap.Drill && !snap.Unavailable
	tl, tr, bl, br, hz, vt := "┌", "┐", "└", "┘", "─", "│"
	borderStyle := p.Linework
	if isTripBorder {
		tl, tr, bl, br, hz, vt = "╔", "╗", "╚", "╝", "═", "║"
		borderStyle = p.BoldRed
	}

	// Left title tag
	site := fallbackText(snap.SiteName, "local-plant")
	leftTag := fmt.Sprintf("[ CONTROL ROD · SITE: %s ]", site)
	if snap.SampleData {
		leftTag += " [SAMPLE DATA]"
	}
	if snap.ScramActive && !snap.Drill && !snap.Unavailable {
		tag := "SCRAM IN FORCE"
		if snap.Spillage {
			tag += " · SPILLAGE"
		}
		if snap.ScramScope != "" {
			tag += " · " + snap.ScramScope
		}
		leftTag = fmt.Sprintf("[ %s %s ]", GlyphTrip, tag)
	} else if snap.Drill && !snap.Unavailable {
		leftTag = fmt.Sprintf("[ %s DRILL %s · SITE: %s ]", GlyphDrill, GlyphDrill, site)
	}

	// Right freshness tag (Law 2: Honest Instruments — never fake live!)
	rightTag := formatFreshnessTag(snap, p)
	topLine := buildTopBorder(tl, tr, hz, leftTag, rightTag, w, borderStyle, func(s string) string {
		if isTripBorder {
			return p.BoldRed(s)
		}
		if snap.Drill && !snap.Unavailable {
			return p.Drill(s)
		}
		return p.BoldSlate(s)
	})

	// Row 1: Rod Gauge + 4 Fixed ISA-101 Annunciator Tiles
	rodCell := renderRodGauge(snap, p)
	// The canonical four (spec §3.8); audit trips and lane/egress blocks count in STUCK.
	ann := deriveAnnunciator(snap)
	tiles := CanonicalTiles(snap)
	asTile := func(q Tile, lit TileState) AnnunciatorTile {
		st := TileNominal
		if !q.Known {
			st = TileUnknown
		} else if q.Count > 0 {
			st = lit
		}
		return AnnunciatorTile{Label: q.Name, Count: q.Count, Known: q.Known, State: st}
	}
	focus := func(i int, s string) string {
		if state.L1Focus == i+1 {
			return "[" + s + "]"
		}
		return s
	}
	t1 := focus(QuietWaiting, renderTile(asTile(tiles[QuietWaiting], TileAttention), snap, p))
	t2 := focus(QuietStuck, renderTile(asTile(tiles[QuietStuck], TileTrip), snap, p))
	t3 := focus(QuietChanged, renderTile(asTile(tiles[QuietChanged], TileChanged), snap, p))
	t4 := focus(QuietScram, renderTile(ann.Scram, snap, p))

	row1Plain := fmt.Sprintf(" %s │ %s │ %s │ %s │ %s", rodCell, t1, t2, t3, t4)
	row1 := frameRow(vt, borderStyle, row1Plain, inner)

	// Row 2: Active core summary + Reserve meters summary + Oversight readout
	coreCell := renderCoreSummary(snap, p)
	reservesCell := renderReservesCompact(snap, p)
	oversightCell := renderOversightCompact(snap, p)
	recMode := fallbackText(snap.FlightRecorderMode, "metadata-only")
	if snap.Unavailable {
		recMode = GlyphUnknown + " UNAVAILABLE"
	}
	row2Plain := fmt.Sprintf(" %s │ %s │ %s │ REC: %s",
		coreCell, reservesCell, oversightCell, p.Muted(recMode))
	row2 := frameRow(vt, borderStyle, row2Plain, inner)

	lines := []string{topLine, row1, row2}

	// Row 3 (always shown when expanded or when reserves have multiple meters)
	if !expanded && len(snap.Reserves) > 0 {
		reserveLine := " RESERVES " + renderReservesInline(snap, p)
		lines = append(lines, frameRow(vt, borderStyle, reserveLine, inner))
	}

	// Navigation tabs strip inside L1 bottom border
	navTag := renderLevelTabs(state.Level, p)
	botLine := buildBottomBorder(bl, br, hz, navTag, w, borderStyle)
	lines = append(lines, botLine)

	return strings.Join(lines, "\n")
}

func renderL1Detail(state AppState, w int) string {
	p := state.Palette
	snap := state.Snapshot
	inner := w - 2

	var lines []string
	if state.L1Focus > 0 {
		lines = append(lines, renderL1Focus(state, w)...)
	}
	lines = append(lines, buildTopBorder("┌", "┐", "─", "[ L1 · RESERVES & OVERSIGHT TELEMETRY ]", "[1-4] Switch Level", w, p.Linework, p.BoldSlate))

	// Detailed Reserve Meters table
	if snap.Unavailable {
		lines = append(lines, frameRow("│", p.Linework, " "+p.Dim(GlyphUnknown+GlyphUnknown+GlyphUnknown+" RESERVE TELEMETRY UNAVAILABLE — API offline or unreachable"), inner))
	} else if len(snap.Reserves) == 0 {
		lines = append(lines, frameRow("│", p.Linework, " "+p.Muted("No provider reserve meters reported yet."), inner))
	} else {
		hdr := fmt.Sprintf(" %-10s %-18s %-18s %-14s %s", "PROVIDER", "5H WINDOW", "7D WINDOW", "STATUS", "DETAIL")
		lines = append(lines, frameRow("│", p.Linework, p.Muted(hdr), inner))
		for _, r := range snap.Reserves {
			w5 := formatReserveWindow(r.Window5h, p)
			w7 := formatReserveWindow(r.Window7d, p)
			st := formatReserveStatus(r.Status, p)
			line := fmt.Sprintf(" %-10s %s %s %s %s",
				p.Slate(TruncatePlain(r.Provider, 10)),
				PadRight(w5, 18),
				PadRight(w7, 18),
				PadRight(st, 14),
				p.Muted(TruncatePlain(r.Detail, max(10, inner-66))),
			)
			lines = append(lines, frameRow("│", p.Linework, line, inner))
		}
	}

	lines = append(lines, p.Linework("├"+strings.Repeat("─", inner)+"┤"))
	lines = append(lines, frameRow("│", p.Linework, " "+renderOversightLine(snap, p), inner))
	lines = append(lines, p.Linework("├"+strings.Repeat("─", inner)+"┤"))
	lines = append(lines, frameRow("│", p.Linework, " "+p.Muted(fitKeys([]string{"w s i ! focus a tile", "Enter go to its work", "2 work list", "Tab type a task", "S SCRAM", "q " + strings.ToLower(quitLabel(state)), "? keys"}, inner-2, "? more")), inner))
	lines = append(lines, p.Linework("└"+strings.Repeat("─", inner)+"┘"))

	return strings.Join(lines, "\n")
}

func formatFreshnessTag(snap PlantSnapshot, p Palette) string {
	if snap.Loading {
		return p.Dim(fmt.Sprintf("[ %s READING… ]", GlyphUnknown))
	}
	if snap.Unavailable {
		return p.Dim(fmt.Sprintf("[ %s UNAVAILABLE ]", GlyphUnknown))
	}
	ts := "unknown"
	if !snap.AsOf.IsZero() {
		ts = snap.AsOf.UTC().Format("15:04:05")
	}
	if snap.Stale {
		return p.Dim(fmt.Sprintf("[ %s NOT LIVE · as of %s UTC ]", GlyphUnknown, ts))
	}
	if snap.ScramActive && !snap.Drill {
		return p.BoldRed(fmt.Sprintf("[ STOPPED · as of %s UTC ]", ts))
	}
	if snap.Drill {
		return p.Drill(fmt.Sprintf("[ %s DRILL %s · as of %s UTC ]", GlyphDrill, GlyphDrill, ts))
	}
	a := snap.Annunciator
	if !a.NeedsYou.Known && !a.AuditTrip.Known && !a.LaneEgress.Known && !a.Scram.Known {
		// The work list is live, but no instrument could be read: say so, never plain LIVE.
		return p.Dim(fmt.Sprintf("[ WORK LIVE · READINGS NOT REPORTED · as of %s UTC ]", ts))
	}
	return p.Slate(fmt.Sprintf("[ LIVE · as of %s UTC ]", ts))
}

func renderRodGauge(snap PlantSnapshot, p Palette) string {
	if snap.Unavailable {
		return p.Dim(fmt.Sprintf("RODS [%s] UNAVAILABLE", strings.Repeat(GlyphUnknown, 5)))
	}
	// Rods drawn withdrawn only when the SCRAM state was read (Law 2): an unread state is unknown.
	if (snap.Stale || !snap.Annunciator.Scram.Known) && !snap.ScramActive {
		return p.Dim(fmt.Sprintf("RODS [%s] UNKNOWN", strings.Repeat(GlyphUnknown, 5)))
	}
	if snap.Drill {
		return p.Drill(fmt.Sprintf("RODS [///  ] %s DRILL %s", GlyphDrill, GlyphDrill))
	}
	pos := snap.RodPosition
	if pos < 0 {
		pos = 0
	}
	if pos > 100 {
		pos = 100
	}
	if snap.ScramActive {
		if pos == 0 {
			pos = 100
		}
		filled := int(math.Round(float64(pos) / 20.0))
		if filled < 1 {
			filled = 1
		}
		if filled > 5 {
			filled = 5
		}
		bar := strings.Repeat("█", filled) + strings.Repeat(" ", 5-filled)
		label := "INSERTED"
		if pos < 100 {
			label = "PROJ BANK"
		}
		return p.BoldRed(fmt.Sprintf("RODS [%s] %s %d%%", bar, label, pos))
	}
	// Normal withdrawn / partial insertion
	filled := int(math.Round(float64(pos) / 20.0))
	if filled > 5 {
		filled = 5
	}
	bar := "│" + strings.Repeat("█", filled) + strings.Repeat(" ", max(0, 3-filled)) + "│"
	if pos == 0 {
		return p.Slate(fmt.Sprintf("RODS [│   │] WITHDRAWN %d%%", pos))
	}
	return p.Slate(fmt.Sprintf("RODS [%s] %d%%", bar, pos))
}

func deriveAnnunciator(snap PlantSnapshot) Annunciator {
	ann := snap.Annunciator
	if ann.NeedsYou.Label == "" {
		ann.NeedsYou.Label = "NEEDS YOU"
	}
	if ann.AuditTrip.Label == "" {
		ann.AuditTrip.Label = "AUDIT TRIP"
	}
	if ann.LaneEgress.Label == "" {
		ann.LaneEgress.Label = "LANE/EGRESS"
	}
	if ann.Scram.Label == "" {
		ann.Scram.Label = "SCRAM"
	}

	if snap.Unavailable {
		ann.NeedsYou.Known = false
		ann.NeedsYou.State = TileUnknown
		ann.AuditTrip.Known = false
		ann.AuditTrip.State = TileUnknown
		ann.LaneEgress.Known = false
		ann.LaneEgress.State = TileUnknown
		ann.Scram.Known = false
		ann.Scram.State = TileUnknown
		return ann
	}

	// Ensure tile states match counts/flags consistently.
	if ann.NeedsYou.Known {
		if ann.NeedsYou.Count > 0 {
			ann.NeedsYou.State = TileAttention
		} else {
			ann.NeedsYou.State = TileNominal
		}
	} else {
		ann.NeedsYou.State = TileUnknown
	}

	if ann.AuditTrip.Known {
		if ann.AuditTrip.Count > 0 {
			ann.AuditTrip.State = TileTrip
		} else {
			ann.AuditTrip.State = TileNominal
		}
	} else {
		ann.AuditTrip.State = TileUnknown
	}

	if ann.LaneEgress.Known {
		if ann.LaneEgress.Count > 0 {
			if ann.LaneEgress.State == TileNominal {
				ann.LaneEgress.State = TileTrip
			}
		} else {
			ann.LaneEgress.State = TileNominal
		}
	} else {
		ann.LaneEgress.State = TileUnknown
	}

	if ann.Scram.Known {
		if snap.ScramActive {
			if snap.Drill {
				ann.Scram.State = TileChanged
				ann.Scram.Detail = GlyphDrill + " DRILL " + GlyphDrill
			} else {
				ann.Scram.State = TileTrip
				if snap.Spillage {
					ann.Scram.Detail = "SPILLAGE"
				} else {
					ann.Scram.Detail = "ACTIVE"
				}
			}
		} else {
			ann.Scram.State = TileNominal
			ann.Scram.Detail = "NONE"
		}
	} else {
		ann.Scram.State = TileUnknown
	}

	return ann
}

func renderTile(t AnnunciatorTile, snap PlantSnapshot, p Palette) string {
	if !t.Known || t.State == TileUnknown {
		return p.Dim(fmt.Sprintf("%s %s ?", GlyphUnknown, t.Label))
	}
	val := fmt.Sprintf("%d", t.Count)
	if t.Detail != "" {
		val = t.Detail
	}
	// Stale telemetry dims lamps by one step (Law 2).
	if snap.Stale && t.State != TileTrip {
		return p.Dim(fmt.Sprintf("%s %s %s", GlyphUnknown, t.Label, val))
	}
	switch t.State {
	case TileAttention:
		return p.BoldAmber(fmt.Sprintf("%s %s %s", GlyphNeedsYou, t.Label, val))
	case TileTrip:
		return p.BoldRed(fmt.Sprintf("%s %s %s", GlyphTrip, t.Label, val))
	case TileChanged:
		if snap.Drill && t.Label == "SCRAM" {
			return p.Drill(fmt.Sprintf("%s %s", t.Label, val))
		}
		return p.Slate(fmt.Sprintf("%s %s %s", GlyphInputChanged, t.Label, val))
	default:
		// Nominal dark board: quiet muted slate, NO amber/red.
		return p.Muted(fmt.Sprintf("%s %s %s", GlyphNominal, t.Label, val))
	}
}

func renderCoreSummary(snap PlantSnapshot, p Palette) string {
	if snap.Unavailable {
		return p.Dim(fmt.Sprintf("CORE %s UNAVAILABLE", GlyphUnknown))
	}
	if snap.ScramActive && !snap.Drill {
		return p.BoldRed(fmt.Sprintf("CORE %s HALTED", GlyphTrip))
	}
	if snap.Drill {
		return p.Drill("CORE DRILL STOP")
	}
	working := 0
	paused := 0
	for _, f := range snap.Fleet {
		if f.State == "working" {
			working++
		} else if f.State == "waiting" {
			paused++
		}
	}
	if working > 0 {
		return p.Cyan(fmt.Sprintf("CORE %s %d ACTIVE", GlyphActive, working))
	}
	if paused > 0 {
		return p.Muted(fmt.Sprintf("CORE %s %d PAUSED", GlyphPaused, paused))
	}
	return p.Muted(fmt.Sprintf("CORE %s IDLE", GlyphNominal))
}

func renderReservesCompact(snap PlantSnapshot, p Palette) string {
	if snap.Unavailable {
		return p.Dim("RESERVES " + GlyphUnknown + " UNAVAIL")
	}
	if len(snap.Reserves) == 0 {
		return p.Muted("RESERVES not reported")
	}
	near := 0
	reported := 0
	maxUsed := -1.0
	for _, r := range snap.Reserves {
		if r.Window5h != nil {
			reported++
			if *r.Window5h > maxUsed {
				maxUsed = *r.Window5h
			}
			if *r.Window5h >= 80 {
				near++
			}
		}
		if r.Window7d != nil {
			reported++
			if *r.Window7d > maxUsed {
				maxUsed = *r.Window7d
			}
			if *r.Window7d >= 80 {
				near++
			}
		}
	}
	if reported == 0 {
		return p.Muted("RESERVES not reported")
	}
	headroom := int(math.Round(100 - maxUsed))
	if headroom < 0 {
		headroom = 0
	}
	if near > 0 {
		// Neutral look-ahead triangle △ — never warm hue (Spec Law 5).
		return p.Slate(fmt.Sprintf("RESERVES %s %d%% min (%d near)", GlyphNear, headroom, near))
	}
	return p.Slate(fmt.Sprintf("RESERVES %d%% min", headroom))
}

func renderReservesInline(snap PlantSnapshot, p Palette) string {
	if snap.Unavailable {
		return p.Dim(GlyphUnknown + " UNAVAILABLE")
	}
	var parts []string
	for _, r := range snap.Reserves {
		w5 := "not reported"
		if r.Window5h != nil {
			w5 = fmt.Sprintf("5h:%.0f%%", *r.Window5h)
		}
		w7 := "not reported"
		if r.Window7d != nil {
			w7 = fmt.Sprintf("7d:%.0f%%", *r.Window7d)
		}
		prefix := ""
		if strings.EqualFold(r.Status, "near") || (r.Window5h != nil && *r.Window5h >= 80) || (r.Window7d != nil && *r.Window7d >= 80) {
			prefix = GlyphNear + " "
		} else if strings.EqualFold(r.Status, "paused") {
			prefix = GlyphPaused + " "
		}
		if r.Window5h == nil && r.Window7d == nil {
			parts = append(parts, p.Muted(fmt.Sprintf("%s%s: not reported", prefix, r.Provider)))
		} else {
			parts = append(parts, p.Slate(fmt.Sprintf("%s%s[%s %s]", prefix, r.Provider, w5, w7)))
		}
	}
	return strings.Join(parts, "  ")
}

// formatReserveWindow draws one meter: used fills left to right, the unused part is dim,
// a tick marks the 80% line, and the value sits beside the bar.
func formatReserveWindow(pct *float64, p Palette) string {
	if pct == nil {
		return p.Muted("not reported")
	}
	v := min(100, max(0, *pct))
	used := int(math.Round(v / 10))
	var fill, rest strings.Builder
	for i := 0; i < 10; i++ {
		cell := "·"
		if i < used {
			cell = "█"
		}
		if i == 8 {
			cell = "│" + cell
		}
		if i < used {
			fill.WriteString(cell)
		} else {
			rest.WriteString(cell)
		}
	}
	text := p.Screen(fill.String()) + p.Dim(rest.String()) + p.Slate(fmt.Sprintf(" %3.0f%%", v))
	if v >= 80 {
		text += p.Slate(" " + GlyphNear)
	}
	return text
}

func formatReserveStatus(status string, p Palette) string {
	switch strings.ToLower(strings.TrimSpace(status)) {
	case "ok", "online":
		return p.Cyan(GlyphActive + " ok")
	case "near":
		return p.Slate(GlyphNear + " near")
	case "paused":
		return p.Muted(GlyphPaused + " paused")
	case "offline":
		return p.Dim(GlyphUnknown + " offline")
	default:
		return p.Muted("not reported")
	}
}

func renderOversightCompact(snap PlantSnapshot, p Palette) string {
	if snap.Unavailable || !snap.Oversight.Known {
		return p.Dim("OVERSIGHT " + GlyphUnknown + " UNAVAIL")
	}
	st := snap.Oversight.EffectiveStatus()
	if strings.HasPrefix(st, "INSUFFICIENT") {
		return p.Muted(fmt.Sprintf("OVERSIGHT n=%d", snap.Oversight.TotalDecisions))
	}
	if st == "DEGRADED" {
		return p.Amber("OVERSIGHT " + GlyphNeedsYou + " DEGRADED")
	}
	return p.Cyan("OVERSIGHT " + GlyphActive + " OK")
}

func renderOversightLine(snap PlantSnapshot, p Palette) string {
	if snap.Unavailable || !snap.Oversight.Known {
		return p.Dim(GlyphUnknown + " not reported")
	}
	o := snap.Oversight
	st := o.EffectiveStatus()
	win := fallbackText(o.WindowLabel, "30d")
	caught := "blind checks not reported"
	if o.BlindPackagesChecked > 0 {
		caught = fmt.Sprintf("blind checks caught %d of %d", o.BlindCatches, o.BlindPackagesChecked)
	}
	overrides := fmt.Sprintf("%d overrides", o.Overrides)
	if o.Overrides == 1 {
		overrides = "1 override"
	}
	summary := fmt.Sprintf("median review %s · %s in %d decisions · %s (%s)",
		dwellText(o), overrides, o.TotalDecisions, caught, win)
	switch {
	case strings.HasPrefix(st, "INSUFFICIENT"):
		return p.Muted(fmt.Sprintf("too few decisions to judge (%d) · ", o.TotalDecisions) + summary)
	case st == "DEGRADED":
		return p.BoldAmber(GlyphNeedsYou + " reviews look rushed · " + summary)
	case st != "OK":
		return p.Muted(summary)
	}
	return p.Cyan(GlyphEvidenced+" ") + p.Slate(summary)
}

// dwellText is the median dwell, or a dash when it was not recorded (Law 2).
func dwellText(o OversightHealth) string {
	if !o.DwellKnown {
		return "—"
	}
	return fmt.Sprintf("%.0fs", o.MedianDwellSeconds)
}

func renderLevelTabs(active ViewLevel, p Palette) string {
	tabs := []struct {
		lvl   ViewLevel
		label string
	}{
		{Level1Overview, "[1] L1 Overview"},
		{Level2Fleet, "[2] L2 Fleet"},
		{Level3Decision, "[3] L3 Decision"},
		{Level4Governance, "[4] L4 Governance"},
	}
	var parts []string
	for _, t := range tabs {
		if t.lvl == active {
			parts = append(parts, p.BoldCyan(t.label))
		} else {
			parts = append(parts, p.Muted(t.label))
		}
	}
	return "[ " + strings.Join(parts, "  ") + " ]"
}

// ---------------------------------------------------------------------------
// L2 — Quiet Fleet Table + Inline Prompt Bar
// ---------------------------------------------------------------------------

func renderL2Fleet(state AppState, w int) string {
	p := state.Palette
	snap := state.Snapshot
	inner := w - 2

	sorted := SortedFleet(snap.Fleet)
	workingCount, needsCount, tripCount := 0, 0, 0
	for _, item := range sorted {
		if item.NeedsYou {
			needsCount++
		}
		if item.FirewallHeld || strings.EqualFold(item.AuditStatus, "TRIP") || item.State == "stuck" {
			tripCount++
		}
		if item.State == "working" {
			workingCount++
		}
	}

	// The counts live on the quiet line above; the list's own title just names it.
	_, _, _ = workingCount, needsCount, tripCount
	headerTitle := fmt.Sprintf("[ WORK · %d ]", len(snap.Fleet))
	if snap.Unavailable {
		headerTitle = "[ WORK ]"
	}
	lines := []string{
		buildTopBorder("┌", "┐", "─", headerTitle, filterTag(state, inner-VisibleWidth(headerTitle)-6), w, p.Linework, p.BoldSlate),
	}

	// Columns: what the work is (its title) first, then where it stands. Lane, mode, audit and the
	// card id are on the selected line below and in L3, so the table stays quiet (Law 1).
	repoW, stageW, agentW, ageW := 14, 13, 8, 5
	if w >= 110 {
		repoW, stageW, agentW = 18, 15, 13
	}
	titleW := max(12, inner-(2+2+1+repoW+1+stageW+1+agentW+1+ageW+1))
	hdr := fmt.Sprintf("  %-2s %-*s %-*s %-*s %-*s %*s",
		"ST", titleW, "WORK", repoW, "REPO", stageW, "STATUS", agentW, "AGENT", ageW, "AGE")
	lines = append(lines, frameRow("│", p.Linework, p.Muted(hdr), inner))

	if snap.Unavailable {
		if snap.Loading {
			lines = append(lines, frameRow("│", p.Linework, "  "+p.Dim(GlyphUnknown+" Reading live work…"), inner))
		} else if snap.SignedOut {
			lines = append(lines, frameRow("│", p.Linework, "  "+p.BoldAmber("Not signed in yet.")+p.Slate(" Press o to open Control Rod in your browser and sign in; your cards appear here after."), inner))
		} else {
			lines = append(lines, frameRow("│", p.Linework, "  "+p.Dim(GlyphUnknown+GlyphUnknown+GlyphUnknown+" Control plane offline — fleet state UNAVAILABLE (never faking zero)"), inner))
		}
	} else if len(sorted) == 0 {
		if state.Filter != "" {
			lines = append(lines, frameRow("│", p.Linework, "  "+p.Muted("Nothing matches the filter. Esc clears it."), inner))
		} else {
			lines = append(lines, frameRow("│", p.Linework, "  "+p.Muted("No work running. Type a task below and press Enter."), inner))
		}
	} else {
		// Law 3 exception folding above ExceptThreshold (40), in the stable row order.
		visible, foldedHealthy := state.VisibleRows()
		selected, _ := state.SelectedFleetItem()
		selectedID := selected.ID

		visible, above, below := scrollWindow(visible, selectedID, state.rowBudget)
		if above > 0 {
			lines = append(lines, frameRow("│", p.Linework, p.Muted(fmt.Sprintf("  ↑ %d more above", above)), inner))
		}
		for _, item := range visible {
			isSel := item.ID == selectedID
			cursor := " "
			if isSel {
				cursor = ">"
			}
			glyph := fleetGlyph(item, p)
			rowText := fmt.Sprintf("%s %s %-*s %-*s %-*s %-*s %*s",
				cursor,
				glyph,
				titleW, TruncatePlain(fallbackText(item.Summary, item.ID), titleW),
				repoW, TruncatePlain(item.Repo, repoW),
				stageW, TruncatePlain(fleetStatus(item), stageW),
				agentW, TruncatePlain(fallbackText(item.Runtime, "—"), agentW),
				ageW, formatAge(item.Age),
			)
			if isSel {
				rowText = p.Selected(StripANSI(rowText))
			}
			lines = append(lines, frameRow("│", p.Linework, rowText, inner))
		}
		if below > 0 {
			lines = append(lines, frameRow("│", p.Linework, p.Muted(fmt.Sprintf("  ↓ %d more below", below)), inner))
		}
		if foldedHealthy > 0 {
			foldMsg := fmt.Sprintf("  %s +%d healthy running folded (press [f] to expand all)", GlyphActive, foldedHealthy)
			lines = append(lines, frameRow("│", p.Linework, p.Muted(foldMsg), inner))
		}
	}

	// Show the selected work's next step in everyday language. The full audit, lane,
	// firewall, and checker details stay on the decision card (Enter).
	lines = append(lines, p.Linework("├"+strings.Repeat("─", inner)+"┤"))
	if item, ok := state.SelectedFleetItem(); ok && !snap.Unavailable {
		lines = append(lines, frameRow("│", p.Linework, selectedWorkLine(state, item, inner), inner))
	} else {
		lines = append(lines, frameRow("│", p.Linework, " "+p.Muted("No item selected."), inner))
	}

	// The prompt: where the room opens, ready to type a task (spec §3.8).
	lines = append(lines, p.Linework("├"+strings.Repeat("─", inner)+"┤"))
	for _, l := range composeLines(state, inner) {
		lines = append(lines, frameRow("│", p.Linework, l, inner))
	}
	lines = append(lines, p.Linework("└"+strings.Repeat("─", inner)+"┘"))
	return strings.Join(lines, "\n")
}

// fleetStatus uses reported work state, rather than the facility's room names.
// A missing state or stage cannot establish that work is being done or checked.
func fleetStatus(item FleetItem) string {
	if len(stuckCauses(item)) > 0 || item.State == "stuck" {
		return "Blocked"
	}
	if item.State == "changed" {
		return "Input changed"
	}
	if item.NeedsYou || item.State == "needs" {
		switch item.GateStage {
		case "release":
			return "Review plan"
		case "accept":
			return "Review change"
		default:
			return "Needs you"
		}
	}
	if item.NotStarted {
		return "Queued"
	}
	switch item.State {
	case "working":
		if strings.EqualFold(item.Stage, "VERIFICATION") {
			return "Checking"
		}
		return "Working"
	case "waiting":
		return "Waiting"
	default:
		return "Unknown"
	}
}

// selectedWorkLine puts the actual next step before a possibly long cause, so it
// remains readable in a small terminal. Stale or unread evidence never reads as clear.
func selectedWorkLine(state AppState, item FleetItem, inner int) string {
	p := state.Palette
	label := "Enter details"
	if item.NeedsYou {
		label = "Enter review"
	}
	if state.PromptMode {
		label = "Esc, then " + label
	} else if state.FilterMode {
		label = "Enter keep filter, then review"
	}
	status := fleetStatus(item)
	style := p.Slate
	switch {
	case state.Snapshot.Stale:
		status = "Last known: " + status
	case len(stuckCauses(item)) > 0:
		status = "Stuck: " + strings.Join(stuckCauses(item), ", ")
		style = p.BoldRed
	case item.NeedsYou:
		status = fallbackText(PlainText(item.Cause), "Waiting on your decision")
		style = p.BoldAmber
	case item.State == "working":
		status = fleetStatus(item)
	case item.State == "waiting":
		status = fallbackText(PlainText(item.Cause), "Waiting")
	case item.State == "changed":
		status = "Input changed after check"
	}
	return " " + p.BoldSlate(label) + p.Muted(" · ") + style(TruncatePlain(status, max(0, inner-VisibleWidth(label)-4)))
}

func fleetGlyph(item FleetItem, p Palette) string {
	if item.FirewallHeld || strings.EqualFold(item.AuditStatus, "TRIP") || strings.EqualFold(item.AuditStatus, "FAILED") || item.State == "stuck" {
		return p.BoldRed(GlyphTrip)
	}
	if item.NeedsYou {
		return p.BoldAmber(GlyphNeedsYou)
	}
	if item.State == "changed" {
		return p.Slate(GlyphInputChanged)
	}
	if item.State == "working" {
		return p.Cyan(GlyphActive)
	}
	if item.State == "waiting" {
		return p.Muted(GlyphPaused)
	}
	return p.Muted(GlyphNominal)
}

func formatAuditCell(item FleetItem, width int, p Palette) string {
	status := strings.ToUpper(strings.TrimSpace(item.AuditStatus))
	if item.FirewallHeld {
		return p.BoldRed(TruncatePlain(GlyphTrip+" FW-HOLD", width))
	}
	switch status {
	case "TRIP", "FAILED":
		return p.BoldRed(TruncatePlain(GlyphTrip+" "+status, width))
	case "HOLD", "DEGRADED":
		return p.Amber(TruncatePlain(GlyphNeedsYou+" "+status, width))
	case "STALE", "UNAVAILABLE":
		return p.Dim(TruncatePlain(GlyphUnknown+" "+status, width))
	case "PASSING":
		return p.Cyan(TruncatePlain(GlyphEvidenced+" PASSING", width))
	case "PENDING":
		return p.Muted(TruncatePlain("PENDING", width))
	case "":
		// Nothing recorded yet: unknown, never a made-up state.
		return p.Dim("—")
	default:
		return p.Muted(TruncatePlain(status, width))
	}
}

// ---------------------------------------------------------------------------
// L3 — 30-Second Decision Instrument
// ---------------------------------------------------------------------------

func renderL3Decision(state AppState, w int) string {
	p := state.Palette
	inner := w - 2

	// The review shows the work as it was when opened; refreshes never swap it.
	item, ok := state.Review.Item, state.Review.Pinned()
	if !ok {
		item, ok = state.SelectedFleetItem()
	}
	if !ok {
		return strings.Join([]string{
			buildTopBorder("┌", "┐", "─", "[ L3 · 30-SECOND DECISION INSTRUMENT ]", "[Esc] Back to L2", w, p.Linework, p.BoldSlate),
			frameRow("│", p.Linework, " "+p.Muted("No work package selected. Press [Esc] or [2] to return to Fleet."), inner),
			p.Linework("└" + strings.Repeat("─", inner) + "┘"),
		}, "\n")
	}

	open := time.Duration(0)
	if !state.ReviewOpenedAt.IsZero() && state.Now.After(state.ReviewOpenedAt) {
		open = state.Now.Sub(state.ReviewOpenedAt)
	}
	right := fmt.Sprintf("[ as you opened it · %d:%02d ago · Esc back ]", int(open.Minutes()), int(open.Seconds())%60)
	if state.Snapshot.SampleData {
		right = fmt.Sprintf("[SAMPLE DATA] %d:%02d ago · Esc back", int(open.Minutes()), int(open.Seconds())%60)
	}
	title := "[ DECIDE · " + TruncatePlain(fallbackText(item.Summary, item.ID), max(12, inner-VisibleWidth(right)-17)) + " ]"
	lines := []string{buildTopBorder("┌", "┐", "─", title, p.Muted(right), w, p.Linework, p.BoldSlate)}
	switch state.Review.Condition {
	case "changed":
		lines = append(lines, frameRow("│", p.Linework, " "+p.BoldAmber(GlyphNeedsYou+" This work changed since you opened it. Deciding is held: press u to reload the review."), inner))
	case "gone":
		lines = append(lines, frameRow("│", p.Linework, " "+p.BoldAmber(GlyphNeedsYou+" This work left the list since you opened it. Deciding is held; Esc goes back."), inner))
	case "not live":
		lines = append(lines, frameRow("│", p.Linework, " "+p.Dim(GlyphUnknown+" Readings stopped being live: this is the work as you opened it. Deciding is held until u reloads it."), inner))
	}

	// The 30-second read: why you, what changed, what blocks it, who checked it, where.
	label := func(name string) string { return " " + p.Muted(PadRight(name, 13)) }
	// A row wraps once at its " · " joins; past two lines the detail keys show the rest.
	row := func(name, text string) {
		parts := wrapStyled(text, inner-15)
		if len(parts) > 2 {
			parts = append(parts[:1], p.Muted("… e shows all of it"))
		}
		for i, part := range parts {
			n := name
			if i > 0 {
				n = ""
			}
			lines = append(lines, frameRow("│", p.Linework, label(n)+clipStyled(part, inner-15), inner))
		}
	}
	row("WHY YOU", decisionWhy(item, p))
	// A detail open in a short window keeps the card to why you and the first blocker,
	// so the detail has room to scroll (Esc brings the whole card back).
	if state.L3Pane != "" && state.Height > 0 && state.Height < 36 {
		blocks := decisionBlocks(item, p)
		more := ""
		if len(blocks) > 1 {
			more = fmt.Sprintf(" (+%d)", len(blocks)-1)
		}
		row("WHAT BLOCKS", blocks[0]+p.Muted(more))
		return renderL3Rest(state, item, lines, w)
	}
	if item.GateStage == "release" && !item.ReadBack.Empty() {
		// Three-way communication: before work starts, the card reads back what it heard and plans.
		for _, r := range readBackRows(item.ReadBack, p) {
			row(r[0], r[1])
		}
	} else {
		changed := decisionChanged(item, p, 3)
		for i, c := range changed {
			name := ""
			if i == 0 {
				name = "WHAT CHANGED"
			}
			row(name, c)
		}
	}
	blocks := decisionBlocks(item, p)
	if len(blocks) > 3 {
		blocks = append(blocks[:2], p.Muted(fmt.Sprintf("… %d more: e shows the evidence", len(blocks)-2)))
	}
	for i, b := range blocks {
		name := ""
		if i == 0 {
			name = "WHAT BLOCKS"
		}
		row(name, b)
	}
	row("CHECKED", decisionChecked(item, p))
	where := fmt.Sprintf("%s (%s) · %s lane · %s · %s",
		item.Repo, fallbackText(item.Branch, "branch —"), fallbackText(item.DataLane, "—"), fallbackText(item.Mode, "—"), item.ID)
	row("WHERE", p.Slate(where))
	return renderL3Rest(state, item, lines, w)
}

// renderL3Rest adds the open detail and the key row under the card's summary lines.
func renderL3Rest(state AppState, item FleetItem, lines []string, w int) string {
	p := state.Palette
	inner := w - 2
	// One detail at a time, scrolled in place, bound to the version you opened.
	if state.L3Pane != "" {
		head := map[string]string{"diff": "THE CHANGE", "evidence": "EVIDENCE", "trace": "RECORD"}[state.L3Pane]
		body := paneBody(item, state.L3Pane, p, inner-3)
		budget := 0
		if !state.l3Measure {
			budget = l3Budget(state, w)
		}
		from := min(state.L3Scroll, max(0, len(body)-budget))
		to := min(len(body), from+budget)
		lines = append(lines, p.Linework("├"+strings.Repeat("─", inner)+"┤"))
		pos := ""
		if len(body) > budget {
			pos = fmt.Sprintf("lines %d–%d of %d · ↑↓ PgUp PgDn scroll", from+1, to, len(body))
		}
		lines = append(lines, frameRow("│", p.Linework, " "+p.BoldSlate(head)+"  "+p.Muted(pos), inner))
		for _, l := range body[from:to] {
			lines = append(lines, frameRow("│", p.Linework, "  "+clipStyled(l, inner-3), inner))
		}
	}

	lines = append(lines, p.Linework("├"+strings.Repeat("─", inner)+"┤"))
	keys := append(decideKeys(item), "d the change", "e evidence", "t record", "u reload", "Esc back")
	if state.L3Pane != "" {
		keys = append([]string{"↑↓ scroll", "Esc close " + state.L3Pane}, keys[:len(keys)-2]...)
	}
	lines = append(lines, frameRow("│", p.Linework, " "+p.Muted(fitKeys(keys, inner-2, "? more")), inner))
	lines = append(lines, p.Linework("└"+strings.Repeat("─", inner)+"┘"))
	return strings.Join(lines, "\n")
}

// l3Budget is how many detail lines fit: the window less the card without its detail,
// the detail's own two lines, and a line for a toast.
func l3Budget(state AppState, w int) int {
	if state.Height <= 0 {
		return 12
	}
	m := state
	m.l3Measure = true
	n := strings.Count(renderL3Decision(m, w), "\n") + 1
	if state.L3Pane == "" {
		n += 2 // the detail's rule and title line
	}
	return max(3, state.Height-n-1)
}

// l3MaxScroll is the last first-line a detail can scroll to.
func l3MaxScroll(state AppState, item FleetItem) int {
	w := min(max(state.Width, minRenderWidth), maxRenderWidth)
	return max(0, len(paneBody(item, state.L3Pane, NewPalette(ColorNone), w-5))-l3Budget(state, w))
}

// paneBody is a decision-card detail, every line wrapped to width so nothing is cut off.
func paneBody(item FleetItem, pane string, p Palette, width int) []string {
	var raw []string
	switch pane {
	case "diff":
		raw = buildL3DiffLines(item, p)
	case "evidence":
		raw = decisionEvidence(item, p)
	case "trace":
		raw = decisionTrace(item, p)
	}
	var out []string
	for _, l := range raw {
		out = append(out, hardWrapStyled(l, width)...)
	}
	return out
}

// leadingStyle is the style codes a styled line opens with.
func leadingStyle(s string) string {
	pre := ""
	for strings.HasPrefix(s[len(pre):], "\x1b[") {
		end := strings.IndexByte(s[len(pre):], 'm')
		if end < 0 {
			break
		}
		pre += s[len(pre) : len(pre)+end+1]
	}
	return pre
}

// wrapStyled breaks a styled line at its " · " joins to fit width (a piece still too long
// is broken by columns), carrying its leading style to each piece.
func wrapStyled(s string, width int) []string {
	if VisibleWidth(s) <= width {
		return []string{s}
	}
	pre, post := leadingStyle(s), ""
	if pre != "" {
		post = "\x1b[0m"
	}
	var out []string
	cur := ""
	flush := func() {
		if cur != "" {
			out = append(out, cur)
			cur = ""
		}
	}
	for _, part := range strings.Split(StripANSI(s), " · ") {
		switch {
		case cur == "" && VisibleWidth(part) <= width:
			cur = part
		case cur != "" && VisibleWidth(cur)+3+VisibleWidth(part) <= width:
			cur += " · " + part
		default:
			flush()
			if VisibleWidth(part) <= width {
				cur = part
				break
			}
			out = append(out, hardWrapStyled(part, width)...)
		}
	}
	flush()
	for i := range out {
		out[i] = pre + out[i] + post
	}
	return out
}

// hardWrapStyled breaks one styled line into pieces of at most width columns, the
// continuation indented, each piece carrying the line's leading style.
func hardWrapStyled(s string, width int) []string {
	if width < 8 || VisibleWidth(s) <= width {
		return []string{s}
	}
	plain := []rune(StripANSI(s))
	pre := leadingStyle(s)
	post := ""
	if pre != "" {
		post = "\x1b[0m"
	}
	var out []string
	first := true
	for len(plain) > 0 {
		lim := width
		lead := ""
		if !first {
			lim, lead = width-2, "  "
		}
		n := min(lim, len(plain))
		if n < len(plain) {
			// Break at the last space that fits, when there is one.
			for i := n; i > lim/2; i-- {
				if plain[i] == ' ' {
					n = i + 1
					break
				}
			}
		}
		out = append(out, pre+lead+strings.TrimRight(string(plain[:n]), " ")+post)
		plain = plain[n:]
		first = false
	}
	return out
}

// decisionWhy says in one line why this card is in front of you.
func decisionWhy(item FleetItem, p Palette) string {
	switch {
	case item.NeedsYou && item.AssuranceHint != "":
		return p.BoldAmber(GlyphNeedsYou + " It waits on your decision · " + item.AssuranceHint)
	case item.NeedsYou && item.NotStarted && item.Cause != "":
		return p.BoldAmber(GlyphNeedsYou + " " + item.Cause)
	case item.NeedsYou:
		return p.BoldAmber(GlyphNeedsYou + " It waits on your decision")
	case item.State == "changed":
		return p.Slate(GlyphInputChanged + " Its input changed after it was checked")
	case len(stuckCauses(item)) > 0:
		return p.BoldRed(GlyphTrip + " It is stuck: " + strings.Join(stuckCauses(item), ", "))
	}
	return p.Slate("Nothing needs you here; this is for reading")
}

// readBackRows are a draft's read-back as labelled rows: what it heard, up to three plan steps and
// up to two choices to confirm, each with how many more there are.
func readBackRows(r ReadBack, p Palette) [][2]string {
	var rows [][2]string
	if h := strings.TrimSpace(r.Heard); h != "" {
		rows = append(rows, [2]string{"I HEARD", PlainText(h)})
	}
	list := func(name string, items []string, n int, numbered bool) {
		for i, it := range items {
			if i == n {
				rows = append(rows, [2]string{"", p.Muted(fmt.Sprintf("… %d more in the app", len(items)-n))})
				break
			}
			label := ""
			if i == 0 {
				label = name
			}
			text := PlainText(it)
			if numbered {
				text = fmt.Sprintf("%d. %s", i+1, text)
			}
			rows = append(rows, [2]string{label, text})
		}
	}
	list("MY PLAN", r.Plan, 3, true)
	list("CONFIRM", r.Confirm, 2, false)
	return rows
}

// decisionChanged is the first lines of the change, with how much more there is.
func decisionChanged(item FleetItem, p Palette, n int) []string {
	var files []string
	for _, l := range item.DiffPreview {
		if strings.HasPrefix(l, "+++ ") {
			files = append(files, strings.TrimPrefix(strings.TrimPrefix(l, "+++ "), "b/"))
		}
	}
	if len(item.DiffPreview) == 0 {
		return []string{p.Dim(GlyphUnknown + " no change attached to this card")}
	}
	var out []string
	if len(files) > 0 {
		out = append(out, p.Slate(fmt.Sprintf("%d file(s): %s", len(files), strings.Join(files, ", "))))
	}
	shown := 0
	for _, l := range buildL3DiffLines(item, p) {
		plain := StripANSI(l)
		if strings.HasPrefix(plain, "+++") || strings.HasPrefix(plain, "---") || strings.HasPrefix(plain, "diff ") || strings.HasPrefix(plain, "index ") {
			continue
		}
		if shown == n {
			break
		}
		out = append(out, l)
		shown++
	}
	if len(item.DiffPreview) > shown {
		out = append(out, p.Muted(fmt.Sprintf("… d shows the whole change (%d lines)", len(item.DiffPreview))))
	}
	return out
}

// decisionBlocks lists what stops the work, each in its own words; unread is said, never clear.
func decisionBlocks(item FleetItem, p Palette) []string {
	var out []string
	if item.FirewallHeld {
		out = append(out, p.BoldRed(GlyphTrip+" held at the firewall: "+fallbackText(item.FirewallDetail, "a standing instruction or memory file changed")))
	}
	for _, c := range stuckCauses(item) {
		if c != "held at the firewall" {
			out = append(out, p.BoldRed(GlyphTrip+" "+c))
		}
	}
	if item.NotStarted && item.Cause != "" {
		out = append(out, p.BoldAmber(GlyphNeedsYou+" not started: "+item.Cause))
	}
	for _, c := range item.Checks {
		if c.Known && !c.Passed {
			out = append(out, p.BoldRed(GlyphTrip+" check failed: "+c.Name+" "+c.Detail))
		}
	}
	up := strings.ToUpper(item.BlindVerdict)
	switch {
	case strings.Contains(up, "FAIL") || strings.Contains(up, "REJECT"):
		out = append(out, p.BoldRed(GlyphTrip+" the blind check did not pass"))
	case strings.Contains(up, "HOLD"):
		out = append(out, p.BoldAmber(GlyphNeedsYou+" the blind check is on hold"))
	}
	for _, f := range item.OverlayFindings {
		if sev := strings.ToLower(f.Severity); f.Stage1Verified && (sev == "critical" || sev == "high") {
			out = append(out, p.BoldRed(GlyphTrip+" "+f.Overlay+" finding: "+f.Message))
		}
	}
	if len(out) > 0 {
		return out
	}
	// Nothing recorded blocks it. Say "nothing blocks it" only when every reading is in.
	var unread []string
	if !item.FirewallKnown {
		unread = append(unread, "firewall")
	}
	if len(item.Checks) == 0 {
		unread = append(unread, "checks")
	} else {
		for _, c := range item.Checks {
			if !c.Known {
				unread = append(unread, "checks")
				break
			}
		}
	}
	if !blindPassed(item.BlindVerdict) {
		unread = append(unread, "blind check")
	}
	if len(unread) > 0 {
		return []string{p.Dim(GlyphUnknown + " nothing recorded blocks it · not reported yet: " + strings.Join(unread, ", "))}
	}
	return []string{p.Cyan(GlyphEvidenced + " nothing blocks it")}
}

// blindPassed is true only for a verdict that says it passed ("PASS…" or "PASSED…").
func blindPassed(v string) bool {
	up := strings.ToUpper(strings.TrimSpace(v))
	return up == "PASS" || up == "PASSED" || strings.HasPrefix(up, "PASS ") || strings.HasPrefix(up, "PASS(") ||
		strings.HasPrefix(up, "PASS:") || strings.HasPrefix(up, "PASSED ") || strings.HasPrefix(up, "PASS ·")
}

// decisionChecked names who wrote and who checked, and how the checks came out.
func decisionChecked(item FleetItem, p Palette) string {
	if item.NotStarted {
		return p.Slate("no agent has started it yet")
	}
	author := fallbackText(item.Runtime, "an unknown agent")
	parts := []string{author + " wrote it"}
	switch {
	case item.CheckerRuntime == "":
		parts = append(parts, "no checker recorded")
	case item.BlindVerdict == "":
		parts = append(parts, item.CheckerRuntime+" is its checker · no verdict recorded yet")
	case strings.EqualFold(item.CheckerRuntime, item.Runtime):
		parts = append(parts, item.CheckerRuntime+" checked its own work: "+item.BlindVerdict)
	default:
		parts = append(parts, item.CheckerRuntime+" checked it blind: "+item.BlindVerdict)
	}
	if len(item.Checks) > 0 {
		passed, known := 0, 0
		for _, c := range item.Checks {
			if c.Known {
				known++
				if c.Passed {
					passed++
				}
			}
		}
		parts = append(parts, fmt.Sprintf("%d of %d checks passed", passed, len(item.Checks)))
		if known < len(item.Checks) {
			parts[len(parts)-1] += fmt.Sprintf(" (%d not run)", len(item.Checks)-known)
		}
	}
	return p.Slate(strings.Join(parts, " · "))
}

// decisionEvidence is the full evidence: checks, findings, what left the machine, the firewall
// and the mapped controls.
func decisionEvidence(item FleetItem, p Palette) []string {
	out := []string{p.Slate("Blind check: " + fallbackText(item.BlindVerdict, "no verdict recorded"))}
	out = append(out, buildL3EvidenceLines(item, p)...)
	egress := fallbackText(item.EgressSummary, "not reported")
	out = append(out, p.Slate("What left the machine: "+egress))
	switch {
	case item.FirewallHeld:
		out = append(out, p.BoldRed(GlyphTrip+" Firewall held: "+fallbackText(item.FirewallDetail, "standing instruction or memory file changed")))
	case item.FirewallKnown:
		out = append(out, p.Cyan(GlyphEvidenced+" Firewall clear: standing instructions and memory pinned"))
	default:
		out = append(out, p.Dim(GlyphUnknown+" Firewall not reported for this card"))
	}
	if len(item.CRGOControls) > 0 {
		out = append(out, p.Muted("Controls: "+strings.Join(item.CRGOControls, ", ")))
	}
	return out
}

// decisionTrace is the record the decision is bound to.
func decisionTrace(item FleetItem, p Palette) []string {
	return []string{
		p.Slate("Version: " + fallbackText(item.RevisionDigest, "not recorded")),
		p.Slate("Evidence: " + fallbackText(item.EvidenceDigest, "not recorded")),
		p.Slate("Bill of materials: " + fallbackText(item.AIBOMDigest, "not recorded")),
		p.Slate("Record kept: " + fallbackText(item.PrivacyMode, "not reported")),
		p.Muted(decideBinds(item)),
	}
}

func buildL3EvidenceLines(item FleetItem, p Palette) []string {
	var out []string
	if len(item.Checks) == 0 {
		out = append(out, p.Muted(GlyphUnknown+" No deterministic Stage-1 checks recorded"))
	} else {
		for _, c := range item.Checks {
			if !c.Known {
				out = append(out, p.Dim(fmt.Sprintf("%s [STAGE-1] %s: not-run", GlyphUnknown, c.Name)))
				continue
			}
			if c.Passed {
				out = append(out, p.Cyan(fmt.Sprintf("%s [STAGE-1] %s (%s)", GlyphEvidenced, c.Name, fallbackText(c.Digest, "ok"))))
			} else {
				out = append(out, p.BoldRed(fmt.Sprintf("%s [STAGE-1] %s FAILED: %s", GlyphTrip, c.Name, c.Detail)))
			}
		}
	}

	out = append(out, p.Muted("── Overlays (QA / Cyber / Gov) ──"))
	if len(item.OverlayFindings) == 0 {
		out = append(out, p.Muted(GlyphNominal+" No overlay findings recorded"))
	} else {
		for _, f := range item.OverlayFindings {
			tag := "[UNVERIFIED NOTE]"
			if f.Stage1Verified {
				tag = "[STAGE-1]"
			}
			sev := strings.ToLower(f.Severity)
			line := fmt.Sprintf("%s %s %s: %s", sevGlyph(sev), tag, f.Overlay, f.Message)
			switch sev {
			case "critical", "high":
				out = append(out, p.BoldRed(line))
			case "medium":
				out = append(out, p.Amber(line))
			default:
				out = append(out, p.Muted(line))
			}
		}
	}
	return out
}

func sevGlyph(sev string) string {
	switch sev {
	case "critical", "high":
		return GlyphTrip
	case "medium":
		return GlyphNeedsYou
	default:
		return GlyphNominal
	}
}

func buildL3DiffLines(item FleetItem, p Palette) []string {
	if len(item.DiffPreview) == 0 {
		return []string{p.Muted("No diff preview attached to this package.")}
	}
	out := make([]string, 0, len(item.DiffPreview))
	for _, raw := range item.DiffPreview {
		switch {
		case strings.HasPrefix(raw, "@@"):
			out = append(out, p.Screen(raw))
		case strings.HasPrefix(raw, "+") && !strings.HasPrefix(raw, "+++"):
			out = append(out, p.Cyan(raw))
		case strings.HasPrefix(raw, "-") && !strings.HasPrefix(raw, "---"):
			out = append(out, p.Red(raw))
		default:
			out = append(out, p.Slate(raw))
		}
	}
	return out
}

// ---------------------------------------------------------------------------
// L4 — Forensic Vault & Living CRGO 5-State Control Matrix
// ---------------------------------------------------------------------------

func renderL4Governance(state AppState, w int) string {
	p := state.Palette
	snap := state.Snapshot
	inner := w - 2
	title := "[ AUDIT ]"
	if snap.SampleData {
		title += " [SAMPLE DATA]"
	}
	lines := []string{buildTopBorder("┌", "┐", "─", title, p.Muted("[ Esc back ]"), w, p.Linework, p.BoldSlate)}
	// A row wraps at its " · " joins rather than clip: each answer is read whole.
	row := func(name, text string) {
		avail := inner - 19
		first := true
		for _, l := range wrapStyled(text, avail) {
			label := ""
			if first {
				label, first = name, false
			}
			lines = append(lines, frameRow("│", p.Linework, " "+p.Muted(PadRight(label, 17))+clipStyled(l, avail), inner))
		}
	}

	// Plain questions first. The controls take the whole box while they are open, so a
	// family is never pushed out of an 80 × 24 window; Esc brings the questions back.
	if !state.L4Controls {
		row("CAN I CHECK IT?", auditCheckLine(state.Audit, p))
		row("THE APP'S RECORD", appRecordLine(snap, p))
		row("WHAT'S MISSING", auditMissingLine(snap, p))
		row("HUMAN OVERSIGHT", renderOversightLine(snap, p))
		row("AUDIT BUNDLE", auditExportLine(state.Export, p))
	} else {
		row("THE CONTROLS", p.Slate("runtime technical evidence, family by family"))
	}

	switch {
	case state.L4Controls && state.L4Family && len(snap.GovernanceRows) > 0:
		fam := snap.GovernanceRows[clampIndex(state.L4FamilyIndex, len(snap.GovernanceRows))]
		lines = append(lines, p.Linework("├"+strings.Repeat("─", inner)+"┤"))
		head := fmt.Sprintf("CONTROLS IN %s (%s)", fam.ID, fam.Name)
		if !snap.MatrixKnown {
			head += " · catalog only, not reported live"
		}
		lines = append(lines, frameRow("│", p.Linework, " "+p.BoldSlate(TruncatePlain(head, inner-2)), inner))
		if !state.l4Measure {
			body := l4FamilyBody(fam, snap, p, inner-2)
			budget := l4Budget(state, w)
			start := min(state.L4Scroll, max(0, len(body)-budget))
			end := min(len(body), start+budget)
			for _, l := range body[start:end] {
				lines = append(lines, frameRow("│", p.Linework, " "+l, inner))
			}
			if len(body) > budget {
				lines = append(lines, frameRow("│", p.Linework, " "+p.Muted(fmt.Sprintf("lines %d-%d of %d · j/k scroll", start+1, end, len(body))), inner))
			}
		}
	case state.L4Controls:
		lines = append(lines, p.Linework("├"+strings.Repeat("─", inner)+"┤"))
		nameW := min(36, max(10, inner-48))
		if !snap.MatrixKnown && len(snap.GovernanceRows) > 0 {
			lines = append(lines, frameRow("│", p.Linework, "  "+p.Dim(GlyphUnknown+" the live matrix is not reported: these are the catalog's families"), inner))
		}
		hdr := fmt.Sprintf("  %-7s %-*s %5s %5s %5s %5s %5s %6s",
			"FAMILY", nameW, "NAME", "EVID", "PART", "GAP", "PROV", "YOURS", "TOTAL")
		lines = append(lines, frameRow("│", p.Linework, p.Muted(hdr), inner))
		if len(snap.GovernanceRows) == 0 {
			lines = append(lines, frameRow("│", p.Linework, "  "+p.Dim(GlyphUnknown+" CRGO matrix unavailable"), inner))
			break
		}
		selIdx := clampIndex(state.L4FamilyIndex, len(snap.GovernanceRows))
		totEvid, totPart, totGap, totProv, totYours := 0, 0, 0, 0, 0
		for i, fam := range snap.GovernanceRows {
			totEvid += fam.EvidencedRuntime
			totPart += fam.Partial
			totGap += fam.Gap
			totProv += fam.InheritedProvider
			totYours += fam.YoursOrganizational
			cursor := " "
			if i == selIdx {
				cursor = ">"
			}
			r := fmt.Sprintf("%s %-7s %-*s %5d %5d %5d %5d %5d %6d",
				cursor, fam.ID, nameW, TruncatePlain(fam.Name, nameW),
				fam.EvidencedRuntime, fam.Partial, fam.Gap, fam.InheritedProvider, fam.YoursOrganizational, fam.Total())
			if i == selIdx {
				r = p.Selected(r)
			} else {
				r = p.Slate(r)
			}
			lines = append(lines, frameRow("│", p.Linework, r, inner))
		}
		totRow := fmt.Sprintf("  %-7s %-*s %5d %5d %5d %5d %5d %6d",
			"TOTAL", nameW, TruncatePlain("9 CRGO Families (5-State Taxonomy)", nameW),
			totEvid, totPart, totGap, totProv, totYours,
			totEvid+totPart+totGap+totProv+totYours)
		lines = append(lines, frameRow("│", p.Linework, p.BoldSlate(totRow), inner))
	}

	if !state.L4Controls && state.L4Export == 0 {
		lines = append(lines, p.Linework("├"+strings.Repeat("─", inner)+"┤"))
		disclaimer := fallbackText(snap.ComplianceDisclaimer, DefaultComplianceDisclaimer)
		for _, dl := range wrapText(disclaimer, inner-2) {
			lines = append(lines, frameRow("│", p.Linework, " "+p.Muted(dl), inner))
		}
	}
	keys := []string{"v check the flight record", "e export", "Tab controls", "Esc back"}
	switch {
	case state.L4Family:
		keys = []string{"j/k scroll", "Esc back to families", "v check", "e export"}
	case state.L4Controls:
		keys = []string{"j/k pick a family", "Enter its controls", "Esc close", "e export"}
	}
	if state.L4Export > 0 {
		lines = append(lines, p.Linework("├"+strings.Repeat("─", inner)+"┤"))
		lines = append(lines, frameRow("│", p.Linework, " "+p.BoldSlate("EXPORT"), inner))
		for i, c := range []string{
			"An audit bundle from this machine (controlrod audit export)",
			"A signed window bundle in the app (opens the app's record)",
		} {
			mark, style := "  ", p.Slate
			if state.L4Export == i+1 {
				mark, style = "> ", p.Selected
			}
			lines = append(lines, frameRow("│", p.Linework, " "+style(mark+TruncatePlain(c, inner-4)), inner))
		}
		keys = []string{"↑↓ choose", "Enter do it", "Esc cancel"}
	}
	lines = append(lines, p.Linework("├"+strings.Repeat("─", inner)+"┤"))
	lines = append(lines, frameRow("│", p.Linework, " "+p.Muted(fitKeys(keys, inner-2, "? more")), inner))
	lines = append(lines, p.Linework("└"+strings.Repeat("─", inner)+"┘"))
	return strings.Join(lines, "\n")
}

// l4FamilyBody is one family's controls, each with its evidence wrapped below it.
func l4FamilyBody(fam GovernanceFamilyRow, snap PlantSnapshot, p Palette, width int) []string {
	if len(fam.Controls) == 0 {
		return []string{p.Dim(GlyphUnknown + " no controls listed for this family")}
	}
	var out []string
	for _, ctrl := range fam.Controls {
		badge := formatCRGOControlBadge(ctrl, snap.Unavailable || !snap.MatrixKnown, p)
		head := PadRight(p.Slate(ctrl.ID), 11) + PadRight(badge, 21) + " " + p.Slate(ctrl.Title)
		out = append(out, clipStyled(head, width))
		if ev := strings.TrimSpace(ctrl.Evidence); ev != "" {
			for _, l := range wrapText(ev, width-4) {
				out = append(out, "    "+p.Muted(l))
			}
		}
	}
	return out
}

// l4Budget is how many lines of a family's controls fit in the window.
func l4Budget(state AppState, w int) int {
	if state.Height <= 0 {
		return 12
	}
	m := state
	m.l4Measure = true
	body, box := renderFrameParts(m)
	n := strings.Count(joinFrame(body, box), "\n")
	return max(3, state.Height-n-1) // one line for "lines a-b of n"
}

func l4MaxScroll(state AppState) int {
	rows := state.Snapshot.GovernanceRows
	if len(rows) == 0 {
		return 0
	}
	w := min(max(state.Width, minRenderWidth), maxRenderWidth)
	fam := rows[clampIndex(state.L4FamilyIndex, len(rows))]
	return max(0, len(l4FamilyBody(fam, state.Snapshot, NewPalette(ColorNone), w-4))-l4Budget(state, w))
}

// auditCheckLine answers "can I check this?" from the last check of the flight record here.
func auditCheckLine(a AuditCheck, p Palette) string {
	switch {
	case a.Running:
		return p.Dim(GlyphUnknown + " checking the flight record on this machine…")
	case !a.Done:
		return p.Slate("Yes: v checks the flight record on this machine now")
	case a.NoLog:
		return p.Muted(GlyphUnknown + " no flight record on this machine yet (it starts with the first run here)")
	case a.Problem != "" || !a.Valid:
		return p.BoldRed(GlyphTrip + " the flight record does not check out: " + fallbackText(a.Problem, "chain broken"))
	}
	anchor := "head file not found, so a cut end would not show"
	if a.Anchored {
		anchor = "reaches its recorded head"
	}
	return p.Cyan(fmt.Sprintf("%s it checks out: %d entries, chain intact, %s · %s", GlyphEvidenced, a.Events, anchor, a.At.UTC().Format("15:04 UTC")))
}

// appRecordLine is the app's signed record, as the matrix reading reports it.
func appRecordLine(snap PlantSnapshot, p Palette) string {
	switch {
	case snap.Unavailable || !snap.ChainKnown:
		return p.Dim(GlyphUnknown + " not reported")
	case !snap.ChainIntact:
		return p.BoldRed(GlyphTrip + " broken: open the app's record view")
	case snap.SealNumber > 0:
		return p.Cyan(fmt.Sprintf("%s intact · last seal #%d", GlyphEvidenced, snap.SealNumber))
	}
	return p.Cyan(GlyphEvidenced + " intact · not sealed yet")
}

// auditMissingLine says what the evidence does not cover yet, by family.
func auditMissingLine(snap PlantSnapshot, p Palette) string {
	if snap.Unavailable || len(snap.GovernanceRows) == 0 || !snap.MatrixKnown {
		return p.Dim(GlyphUnknown + " not reported")
	}
	var gaps, yours, partial []string
	nGap, nYours, nPart := 0, 0, 0
	for _, f := range snap.GovernanceRows {
		if f.Gap > 0 {
			nGap += f.Gap
			gaps = append(gaps, f.ID)
		}
		if f.YoursOrganizational > 0 {
			nYours += f.YoursOrganizational
			yours = append(yours, f.ID)
		}
		if f.Partial > 0 {
			nPart += f.Partial
			partial = append(partial, f.ID)
		}
	}
	if nGap+nYours+nPart == 0 {
		return p.Cyan(GlyphEvidenced + " nothing: every control has runtime evidence or a provider")
	}
	var parts []string
	if nGap > 0 {
		parts = append(parts, fmt.Sprintf("%d with no evidence (%s)", nGap, strings.Join(gaps, ", ")))
	}
	if nYours > 0 {
		parts = append(parts, fmt.Sprintf("%d your organization shows (%s)", nYours, strings.Join(yours, ", ")))
	}
	if nPart > 0 {
		parts = append(parts, fmt.Sprintf("%d partly evidenced (%s)", nPart, strings.Join(partial, ", ")))
	}
	return p.Slate(strings.Join(parts, " · ") + " · Tab lists them")
}

// auditExportLine is the last audit bundle written.
func auditExportLine(e AuditExport, p Palette) string {
	switch {
	case e.Running:
		return p.Dim(GlyphUnknown + " writing…")
	case e.Err != "" && e.Dir != "":
		return p.Amber(GlyphNeedsYou + " written to " + e.Dir + ", with a warning: " + e.Err)
	case e.Err != "":
		return p.BoldRed(GlyphTrip + " not written: " + e.Err)
	case e.Done && e.Note != "":
		return p.Cyan(GlyphEvidenced + " written to " + e.Dir + " · " + e.Note)
	case e.Done:
		return p.Cyan(GlyphEvidenced + " written to " + e.Dir)
	}
	return p.Slate("e writes one you can check away from this machine")
}

func formatCRGOControlBadge(ctrl GovernanceControl, unavailable bool, p Palette) string {
	if unavailable && (ctrl.Status == CRGOEvidencedRuntime || ctrl.Status == CRGOPartial) {
		return p.Dim(GlyphUnknown + " UNAVAILABLE")
	}
	live := strings.ToUpper(strings.TrimSpace(ctrl.LiveStatus))
	switch ctrl.Status {
	case CRGOEvidencedRuntime:
		switch live {
		case "FAILED":
			return p.BoldRed(GlyphTrip + " FAILED")
		case "DEGRADED":
			return p.Amber(GlyphNeedsYou + " DEGRADED")
		case "STALE", "UNAVAILABLE":
			return p.Dim(GlyphUnknown + " " + live)
		default:
			return p.Cyan(GlyphEvidenced + " evidenced-runtime")
		}
	case CRGOPartial:
		return p.Amber(GlyphNeedsYou + " partial")
	case CRGOGap:
		return p.Muted(GlyphGap + " gap")
	case CRGOInheritedProvider:
		return p.Muted(GlyphProvider + " inherited-provider")
	case CRGOYoursOrganizational:
		return p.Muted(GlyphYours + " yours-organizational")
	default:
		return p.Dim(GlyphUnknown + " " + fallbackText(ctrl.Status, "unknown"))
	}
}

// ---------------------------------------------------------------------------
// Modals & Shared Box Drawing Helpers
// ---------------------------------------------------------------------------

func renderScramConfirm(state AppState, w int) string {
	p := state.Palette
	inner := w - 2
	cancel, scram := "[ Cancel ]", "[ Open SCRAM in the app ]"
	if state.ScramChoice == 1 {
		scram = p.BoldRed("▸" + scram)
		cancel = p.Muted(" " + cancel)
	} else {
		cancel = p.BoldSlate("▸" + cancel)
		scram = p.Muted(" " + scram)
	}
	lines := []string{
		buildTopBorder("╔", "╗", "═", "[ "+GlyphTrip+" CONFIRM EMERGENCY SCRAM ]", "[Esc] Cancel", w, p.BoldRed, p.BoldRed),
		frameRow("║", p.BoldRed, " "+p.BoldRed("SCRAM halts active agent runs and quarantines uncommitted worktrees."), inner),
		frameRow("║", p.BoldRed, " "+p.Slate("You pull it in the app, where you choose its scope: this project or the whole organization."), inner),
		frameRow("║", p.BoldRed, " "+cancel+"   "+scram, inner),
		frameRow("║", p.BoldRed, " "+p.Muted("← → choose · Enter does the chosen one · Esc cancels"), inner),
		p.BoldRed("╚" + strings.Repeat("═", inner) + "╝"),
	}
	return strings.Join(lines, "\n")
}

// renderReturnNote is the box the return's note is typed in: its last lines, so the end shows.
func renderReturnNote(state AppState, w int) string {
	p := state.Palette
	inner := w - 2
	n := state.ReturnNote
	lines := []string{
		buildTopBorder("┌", "┐", "─", "[ SEND BACK: WHAT SHOULD CHANGE? ]", "[Esc] Leave it", w, p.Linework, p.BoldSlate),
		frameRow("│", p.Linework, " "+p.Muted(TruncatePlain(n.Title+" · revision "+strconv.Itoa(n.Revision), inner-2)), inner),
	}
	typed := wrapText(PlainText(n.Text)+"▏", inner-2)
	if len(typed) > 4 {
		typed = typed[len(typed)-4:]
	}
	for _, l := range typed {
		lines = append(lines, frameRow("│", p.Linework, " "+p.Slate(l), inner))
	}
	lines = append(lines,
		frameRow("│", p.Linework, " "+p.Muted("Enter sends it back with this note · Esc sends nothing"), inner),
		p.Linework("└"+strings.Repeat("─", inner)+"┘"),
	)
	return strings.Join(lines, "\n")
}

func renderQuitConfirm(state AppState, w int) string {
	p := state.Palette
	inner := w - 2
	lines := []string{
		buildTopBorder("┌", "┐", "─", "[ QUIT THE CONTROL ROOM? ]", "[Esc] Stay", w, p.Linework, p.BoldSlate),
	}
	// Wrapped, so the session's line is read whole at any width.
	for _, l := range wrapText(quitSummary(state), inner-2) {
		lines = append(lines, frameRow("│", p.Linework, " "+p.Slate(l), inner))
	}
	lines = append(lines,
		frameRow("│", p.Linework, " "+p.Muted("Enter quits · Esc stays"), inner),
		p.Linework("└"+strings.Repeat("─", inner)+"┘"),
	)
	return strings.Join(lines, "\n")
}

func renderHelp(state AppState, w int) string {
	p := state.Palette
	inner := w - 2
	lines := []string{buildTopBorder("┌", "┐", "─", "[ KEYS THAT WORK NOW ]", "[Esc] Close", w, p.Linework, p.BoldSlate)}
	for _, k := range helpKeys(state) {
		lines = append(lines, frameRow("│", p.Linework, fmt.Sprintf(" %-14s %s", p.BoldSlate(k[0]), p.Slate(k[1])), inner))
	}
	lines = append(lines, p.Linework("└"+strings.Repeat("─", inner)+"┘"))
	return strings.Join(lines, "\n")
}

func renderHistory(state AppState, w int) string {
	p := state.Palette
	inner := w - 2
	lines := []string{buildTopBorder("┌", "┐", "─", "[ TASKS YOU SENT ]", "[Esc] Back to your draft", w, p.Linework, p.BoldSlate)}
	lines = append(lines, frameRow("│", p.Linework, " "+p.Cyan("search ›")+" "+p.BoldSlate(state.Hist.Query), inner))
	matches := state.HistoryMatches()
	if len(matches) == 0 {
		lines = append(lines, frameRow("│", p.Linework, " "+p.Muted("Nothing matches"), inner))
	}
	// Eight at a time, scrolled so the chosen one is always on screen.
	sel := clampIndex(state.Hist.Index, len(matches))
	from := max(0, sel-7)
	to := min(len(matches), from+8)
	if from > 0 {
		lines = append(lines, frameRow("│", p.Linework, " "+p.Muted(fmt.Sprintf("↑ %d newer", from)), inner))
	}
	for i := from; i < to; i++ {
		m := matches[i]
		mark, style := "  ", p.Slate
		if i == sel {
			mark, style = "▸ ", p.BoldSlate
		}
		lines = append(lines, frameRow("│", p.Linework, " "+mark+style(TruncatePlain(m, inner-4)), inner))
	}
	if to < len(matches) {
		lines = append(lines, frameRow("│", p.Linework, " "+p.Muted(fmt.Sprintf("↓ %d older: type to narrow", len(matches)-to)), inner))
	}
	lines = append(lines, frameRow("│", p.Linework, " "+p.Muted("↑↓ choose · Enter puts it in the prompt (it does not send) · Esc goes back"), inner))
	lines = append(lines, p.Linework("└"+strings.Repeat("─", inner)+"┘"))
	return strings.Join(lines, "\n")
}

func renderToast(state AppState, w int) string {
	p := state.Palette
	return " " + p.Screen(TruncatePlain(state.StatusToast, w-2))
}

func buildTopBorder(tl, tr, hz, leftPlain, rightStyled string, w int, borderStyle, titleStyle func(string) string) string {
	inner := w - 2
	rightW := VisibleWidth(rightStyled)
	if room := inner - rightW - 3; VisibleWidth(leftPlain) > room {
		// The title gives way so the border never runs past the window.
		leftPlain = TruncatePlain(leftPlain, max(1, room-1)) + "]"
	}
	leftW := VisibleWidth(leftPlain)
	fill := inner - leftW - rightW - 2
	if fill < 1 {
		fill = 1
	}
	return borderStyle(tl+hz) + titleStyle(leftPlain) + borderStyle(strings.Repeat(hz, fill)) + rightStyled + borderStyle(hz+tr)
}

func buildBottomBorder(bl, br, hz, tagStyled string, w int, borderStyle func(string) string) string {
	inner := w - 2
	tagW := VisibleWidth(tagStyled)
	fill := inner - tagW - 2
	if fill < 1 {
		fill = 1
	}
	return borderStyle(bl+hz) + tagStyled + borderStyle(strings.Repeat(hz, fill)+hz+br)
}

func frameRow(vt string, borderStyle func(string) string, content string, inner int) string {
	clipped := clipStyled(content, inner)
	return borderStyle(vt) + PadRight(clipped, inner) + borderStyle(vt)
}

// clipStyled trims a possibly-ANSI-styled string so its visible width does not exceed maxW.
func clipStyled(s string, maxW int) string {
	if VisibleWidth(s) <= maxW {
		return s
	}
	// Fall back to truncating plain text if overflowing narrow terminal.
	return TruncatePlain(StripANSI(s), maxW)
}

func formatAge(d time.Duration) string {
	if d < 0 {
		// Unknown (Law 2): never shown as 0s.
		return "—"
	}
	if d < time.Minute {
		return fmt.Sprintf("%ds", int(d.Seconds()))
	}
	if d < time.Hour {
		return fmt.Sprintf("%dm", int(d.Minutes()))
	}
	if d < 24*time.Hour {
		return fmt.Sprintf("%dh", int(d.Hours()))
	}
	return fmt.Sprintf("%dd", int(d.Hours()/24))
}

func wrapText(s string, width int) []string {
	if width <= 10 || len(s) <= width {
		return []string{s}
	}
	words := strings.Fields(s)
	var lines []string
	var cur strings.Builder
	for _, word := range words {
		if cur.Len() == 0 {
			cur.WriteString(word)
			continue
		}
		if cur.Len()+1+len(word) <= width {
			cur.WriteByte(' ')
			cur.WriteString(word)
		} else {
			lines = append(lines, cur.String())
			cur.Reset()
			cur.WriteString(word)
		}
	}
	if cur.Len() > 0 {
		lines = append(lines, cur.String())
	}
	return lines
}

// quitLabel is what [q] says: Quit, or where it goes back to when opened from a coding session.
func quitLabel(st AppState) string {
	if st.QuitLabel != "" {
		return st.QuitLabel
	}
	return "Quit"
}

// promptWithCursor draws the draft with the cursor where it is, scrolled so the cursor
// stays in view within width cells.
func promptWithCursor(state AppState, width int) string {
	p := state.Palette
	r := []rune(state.PromptBuffer)
	cur := clampCursor(state.PromptCursor, len(r))
	width = max(8, width)
	start := 0
	if cur >= width {
		start = cur - width + 1
	}
	end := min(len(r), start+width)
	before := string(r[start:cur])
	at, after := " ", ""
	if cur < end {
		at = string(r[cur])
		after = string(r[cur+1 : end])
	}
	cursor := "▏" + at // no color: a thin bar marks the cursor
	if p.Mode != ColorNone {
		cursor = ansiRev + at + ansiReset
	}
	return p.BoldSlate(before) + cursor + p.BoldSlate(after)
}

// filterTag fits in room columns (what the border has left beside the title).
func filterTag(state AppState, room int) string {
	p := state.Palette
	switch {
	case state.FilterMode:
		return p.Cyan("[ filter › ") + p.BoldSlate(lastRunes(state.Filter, max(4, min(40, room-14)))) + p.Cyan("▏]")
	case state.Filter != "":
		return p.Cyan("[ filter: " + TruncatePlain(state.Filter, max(4, min(40, room-25))) + " · Esc clears ]")
	}
	return ""
}

// lastRunes keeps the end of s (where you are typing), marked when cut.
func lastRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return "…" + string(r[len(r)-n+1:])
}

// composeLines draws the bottom of the work list: the / menu while a command is typed,
// the receipt for the last task sent, the prompt, and one row naming the keys that work now.
func composeLines(state AppState, inner int) []string {
	p := state.Palette
	var out []string
	if state.PromptMode && IsCommandDraft(state.PromptBuffer) {
		for _, c := range MatchCommands(state.PromptBuffer) {
			out = append(out, "   "+p.BoldSlate(fmt.Sprintf("%-8s", c.Name))+" "+p.Muted(c.Doc))
		}
	}
	if len(state.Unsent) > 0 {
		out = append(out, " "+p.Amber(fmt.Sprintf("%d unsent task(s) saved · /retry restores one from an empty prompt", len(state.Unsent))))
	}
	if line := state.Receipt.Line(); line != "" {
		style := p.Slate
		if state.Receipt.Stage == "failed" {
			style = p.Amber
			if !state.Receipt.Deferred && !state.PromptMode {
				line = strings.Replace(line, "Press Enter to try again", "Tab restores prompt; Enter sends", 1)
			}
		}
		out = append(out, " "+style(line))
	}
	repoLabel := fallbackText(state.PromptRepoName, filepath.Base(fallbackText(state.PromptRepo, "this folder")))
	switch {
	case state.PromptMode && state.PromptBuffer == "":
		cursor := "▏"
		if p.Mode != ColorNone {
			cursor = ansiRev + " " + ansiReset
		}
		hint := "type a task for " + repoLabel
		if state.NoRepo != "" {
			hint = TruncatePlain(state.NoRepo, inner-4)
		}
		out = append(out, " "+p.BoldCyan("›")+" "+cursor+p.Muted(hint))
	case state.PromptMode:
		out = append(out, " "+p.BoldCyan("›")+" "+promptWithCursor(state, inner-4))
	case state.PromptBuffer != "":
		out = append(out, " "+p.Muted("› "+TruncatePlain(state.PromptBuffer, inner-14)+"  (draft)"))
	default:
		hint := "Tab to type a task for " + repoLabel
		if state.NoRepo != "" {
			hint = TruncatePlain(state.NoRepo, inner-4)
		}
		out = append(out, " "+p.Muted("› "+hint))
	}
	more := "? more"
	if state.PromptMode || state.FilterMode {
		more = "F1 more" // ? is a letter while typing
	}
	out = append(out, " "+p.Muted(fitKeys(footerKeys(state), inner-2, more)))
	return out
}

// enterLabel names what Enter does on the selected work (spec §3.8: one key, always labeled).
func enterLabel(state AppState) string {
	if item, ok := state.SelectedFleetItem(); ok && item.NeedsYou {
		return "decide"
	}
	return "details"
}

// footerKeys is the one row that says what works right now, most important first.
func footerKeys(state AppState) []string {
	keys := footerKeysFor(state)
	if state.SessionLabel != "" && !state.ScramConfirm && !state.QuitConfirm && !state.Help && !state.Hist.Open && state.ReturnNote.ID == "" {
		keys = append([]string{"Ctrl+] back to " + state.SessionLabel}, keys...)
	}
	return keys
}

func footerKeysFor(state AppState) []string {
	switch {
	case state.ScramConfirm:
		return []string{"← → choose", "Enter does the chosen one", "Esc cancels"}
	case state.QuitConfirm:
		return []string{"Enter quits", "Esc stays"}
	case state.Help:
		return []string{"Esc closes the keys"}
	case state.Hist.Open:
		return []string{"↑↓ choose", "Enter puts it in the prompt", "Esc back to your draft"}
	case state.ReturnNote.ID != "":
		return []string{"Enter sends it back", "Esc sends nothing", "Ctrl+U clears"}
	case state.FilterMode:
		return []string{"type to filter", "Enter keep", "Esc clear"}
	case state.PromptMode && IsCommandDraft(state.PromptBuffer):
		return []string{"Enter run the command", "Esc work list", "// starts a task with a slash"}
	case state.PromptMode:
		return []string{"Code · Enter send task", "Esc work list", "/ commands", "Ctrl+R past tasks", "F2 SCRAM", "F1 keys"}
	}
	return []string{"Enter " + enterLabel(state), "↑↓ pick", "t its shell", "Tab type a task", "q " + strings.ToLower(quitLabel(state)),
		"] next needing you", "/ filter", "S SCRAM", "? keys"}
}

// fitKeys joins as many keys as fit in width, ending with "? more" when some are left out.
func fitKeys(keys []string, width int, more string) string {
	all := strings.Join(keys, " · ")
	if VisibleWidth(all) <= width {
		return all
	}
	for n := len(keys) - 1; n > 0; n-- {
		s := strings.Join(keys[:n], " · ") + " · " + more
		if VisibleWidth(s) <= width {
			return s
		}
	}
	return TruncatePlain(keys[0], width)
}

// helpKeys lists the keys for the current focus.
func helpKeys(state AppState) [][2]string {
	if state.Level == Level4Governance {
		return [][2]string{
			{"v", "check the flight record on this machine now"},
			{"e", "export: a bundle from this machine, or the app's signed bundle"},
			{"Tab", "the control families"},
			{"j/k", "pick a family; Enter opens its controls and evidence"},
			{"Esc", "one step back, then to the work list"},
			{"S or F2", "SCRAM confirmation (starts on Cancel)"},
		}
	}
	if state.Level == Level3Decision {
		return [][2]string{
			decideHelp(state, false),
			decideHelp(state, true),
			{"d e t", "the whole change, the evidence, the record it is bound to"},
			{"Tab", "next of those"},
			{"↑↓ PgUp PgDn", "scroll the open one"},
			{"u", "reload the review when the work changed"},
			{"Esc", "close the open one, then back to the work list"},
			{"S or F2", "SCRAM confirmation (starts on Cancel)"},
		}
	}
	if state.PromptMode {
		return [][2]string{
			{"Enter", "send it; a receipt follows the new work"},
			{"/agent /shell", "your coding agent or shell, here"},
			{"/chat /code", "switch views · Ctrl+P keeps a draft"},
			{"/ask-card", "inspect the selected card revision"},
			{"/open /retry", "open the app or restore a queued unsent task"},
			{"/quit /scram", "leave the room, or open the SCRAM confirmation"},
			{"//", "start a task with a slash"},
			{"Ctrl+R", "past tasks (puts one in the prompt, never sends)"},
			{"←→ Home End", "move; Option-←→ by word; Ctrl+A/E/U/K/W edit"},
			{"Esc or Tab", "the work list (your draft stays)"},
			{"Ctrl+C", "clear the draft (never quits)"},
			{"F2", "SCRAM confirmation (starts on Cancel)"},
		}
	}
	return [][2]string{
		{"↑↓ j k", "pick work"},
		{"Enter", "decide when it needs you, else details"},
		{"] [", "next or previous work needing you"},
		{"/", "filter the list (Esc clears)"},
		{"Tab or Esc", "back to typing a task"},
		{"1 2 3 4", "glance, work, review, audit"},
		{"w s i !", "on the glance level: focus waiting, stuck, input changed, SCRAM"},
		{"t", "the picked card's own shell, inside the room (Ctrl+] back)"},
		{"o", "open the app"},
		{"S or F2", "SCRAM confirmation (starts on Cancel)"},
		{"q", "quit (says what keeps running first)"},
	}
}

// scrollWindow keeps at most budget rows (0 = all), the selection always in view. The
// "more above/below" lines come out of the budget.
func scrollWindow(rows []FleetItem, selectedID string, budget int) (shown []FleetItem, above, below int) {
	if budget <= 0 || len(rows) <= budget {
		return rows, 0, 0
	}
	sel := 0
	for i, it := range rows {
		if it.ID == selectedID {
			sel = i
		}
	}
	n := max(1, budget-2) // room for both markers
	start := 0
	if sel >= n {
		start = sel - n + 1
	}
	end := min(len(rows), start+n)
	return rows[start:end], start, len(rows) - end
}

// tileMatches reports whether work belongs under a focused L1 tile.
func tileMatches(it FleetItem, tile int) bool {
	switch tile {
	case QuietWaiting:
		return it.NeedsYou
	case QuietStuck:
		return len(stuckCauses(it)) > 0
	case QuietChanged:
		return it.State == "changed"
	}
	return false
}

// renderL1Focus lists the work under the focused tile (SCRAM shows its state and how to act).
func renderL1Focus(state AppState, w int) []string {
	p := state.Palette
	inner := w - 2
	tile := state.L1Focus - 1
	tiles := CanonicalTiles(state.Snapshot)
	lines := []string{buildTopBorder("┌", "┐", "─", "[ "+tiles[tile].Name+" ]", "[Esc] Clear focus", w, p.Linework, p.BoldSlate)}
	if tile == QuietScram {
		msg := "No SCRAM in force."
		switch {
		case !tiles[QuietScram].Known:
			msg = GlyphUnknown + " SCRAM state not reported."
		case tiles[QuietScram].Lit:
			msg = "SCRAM in force" + map[bool]string{true: " · " + state.Snapshot.ScramScope, false: ""}[state.Snapshot.ScramScope != ""] + "."
		}
		lines = append(lines, frameRow("│", p.Linework, " "+p.Slate(msg)+p.Muted("  S opens the SCRAM confirmation (it starts on Cancel)."), inner))
	} else {
		n := 0
		for _, it := range state.Rows() {
			if !tileMatches(it, tile) {
				continue
			}
			n++
			cause := ""
			if tile == QuietStuck {
				cause = p.Muted(" (" + strings.Join(stuckCauses(it), ", ") + ")")
			}
			lines = append(lines, frameRow("│", p.Linework, " "+fleetGlyph(it, p)+" "+p.Slate(TruncatePlain(fallbackText(it.Summary, it.ID), inner-40))+cause, inner))
		}
		if n == 0 {
			msg := "Nothing here."
			if !tiles[tile].Known {
				msg = GlyphUnknown + " Not reported."
			}
			lines = append(lines, frameRow("│", p.Linework, " "+p.Muted(msg), inner))
		}
	}
	lines = append(lines, p.Linework("└"+strings.Repeat("─", inner)+"┘"))
	return lines
}

// signsHere is true when the room can sign the decision itself: the gate and revision are known.
func signsHere(item FleetItem) bool {
	return item.RevisionKnown && (item.GateStage == "release" || item.GateStage == "accept")
}

// decideKeys are the decision card's a and r, as they work for this item.
func decideKeys(item FleetItem) []string {
	switch {
	case item.RevisionKnown && item.GateStage != "" && !signsHere(item):
		return []string{"r return in the app"} // nothing to sign at this gate yet
	case !signsHere(item):
		return []string{"a accept in the app", "r return in the app"}
	case item.GateStage == "release":
		return []string{"a release"}
	}
	return []string{"a accept", "r send back"}
}

// decideBinds says what a signature here binds.
func decideBinds(item FleetItem) string {
	if !signsHere(item) {
		return "a and r open the card in the app as it is then: check it shows this version."
	}
	if returnsHere(item) {
		return fmt.Sprintf("a and r decide revision %d; the app refuses it if the work changed.", item.Revision)
	}
	return fmt.Sprintf("a decides revision %d; the app refuses it if the work changed.", item.Revision)
}

func decideHelp(state AppState, back bool) [2]string {
	item, ok := state.Review.Item, state.Review.Pinned()
	if !ok {
		item, _ = state.SelectedFleetItem()
	}
	switch {
	case !signsHere(item) && back:
		return [2]string{"r", "return: opens it in the app to send it back with a note"}
	case !signsHere(item):
		return [2]string{"a", "accept: opens this card in the app, where you sign"}
	case back && returnsHere(item):
		return [2]string{"r", "send back: type what to change, then Enter (it asks for your key only if this card needs a signature)"}
	case back:
		return [2]string{"r", "return: opens it in the app to send it back with a note"}
	}
	return [2]string{"a", DecisionWords(item.GateStage) + ": with your security key here in the frame, or a press in the app if you have none"}
}
