package tui

import (
	"fmt"
	"strings"
)

// Signals outside the window (spec §3.8, plan step 16): the window title, the tab or taskbar
// progress mark (OSC 9;4, shown by terminals that support it) and one bell. They change only
// when attention changes, never repeat, and clear when resolved. Unread readings send nothing.

// Attention is what the signals show.
type Attention struct {
	Known      bool
	NeedsYou   int
	ScramKnown bool
	Scram      bool
}

// AttentionOf reads attention from a snapshot: nothing is claimed from a reading that is not in.
func AttentionOf(snap PlantSnapshot) Attention {
	t := CanonicalTiles(snap)
	a := Attention{ScramKnown: t[QuietScram].Known, Scram: t[QuietScram].Lit}
	if snap.Unavailable || snap.Stale || snap.Loading || !t[QuietWaiting].Known {
		return a
	}
	a.Known, a.NeedsYou = true, t[QuietWaiting].Count
	return a
}

// Carry keeps the last confirmed attention through a reading that is not in: an unknown
// reading neither clears what needs you nor rings again when it comes back.
func Carry(shown, next Attention) Attention {
	if !next.Known && shown.Known {
		next.Known, next.NeedsYou = true, shown.NeedsYou
	}
	if !next.ScramKnown && shown.ScramKnown {
		next.ScramKnown, next.Scram = true, shown.Scram
	}
	return next
}

// SignalChange is the escape text that moves the window's signals from prev to next: empty
// when nothing a person would notice changed. force redraws them (after a shell or agent had
// the window, which may have set its own title) without ringing again.
func SignalChange(prev, next Attention, project string, force, mark bool) string {
	if prev == next && !force {
		return ""
	}
	var b strings.Builder
	setMark := func(m string) {
		if mark {
			b.WriteString(m)
		}
	}
	title := "Control Rod"
	if project != "" {
		title += " · " + project
	}
	switch {
	case next.Scram:
		title = "■ SCRAM · " + title
		setMark("\x1b]9;4;2;100\x07") // error mark
	case next.Known && next.NeedsYou > 0:
		title = fmt.Sprintf("▲ %d need you · %s", next.NeedsYou, title)
		setMark("\x1b]9;4;4;100\x07") // warning mark
	default:
		setMark("\x1b]9;4;0;0\x07") // cleared
	}
	fmt.Fprintf(&b, "\x1b]2;%s\x07", title)
	// One bell when something first needs you (or SCRAM first appears); never again for the same.
	firstNeeds := next.Known && next.NeedsYou > 0 && !(prev.Known && prev.NeedsYou > 0)
	if prev != next && (firstNeeds || (next.Scram && !prev.Scram)) {
		b.WriteString("\a")
	}
	return b.String()
}

// SignalsClear is written on the way out: no mark left behind.
const SignalsClear = "\x1b]9;4;0;0\x07"

// TitleRestore gives the window its title back: a blank title first, so a terminal without
// a title stack is not left saying "need you", then the saved title where there is one.
const TitleRestore = "\x1b]2;\x07\x1b[23;0t"

// ProgressMarkSupported says whether this terminal shows the OSC 9;4 tab mark. Elsewhere the
// same sequence can show as a notification, so it is sent only where it is known to work.
func ProgressMarkSupported(getenv func(string) string) bool {
	if getenv("WT_SESSION") != "" || getenv("ConEmuPID") != "" {
		return true
	}
	switch getenv("TERM_PROGRAM") {
	case "ghostty", "WezTerm":
		return true
	case "iTerm.app":
		var major, minor int
		_, _ = fmt.Sscanf(getenv("TERM_PROGRAM_VERSION"), "%d.%d", &major, &minor)
		var patch int
		_, _ = fmt.Sscanf(getenv("TERM_PROGRAM_VERSION"), "%d.%d.%d", &major, &minor, &patch)
		// The tab mark arrived in 3.6.6; before it OSC 9 posts a desktop notification.
		return major > 3 || (major == 3 && (minor > 6 || (minor == 6 && patch >= 6)))
	}
	return false
}
