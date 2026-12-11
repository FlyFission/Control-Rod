// Package tui implements the Control Rod ISA-101 Generation III+ Control Room
// terminal interface using pure Go standard library rendering.
package tui

import (
	"fmt"
	"strings"
	"unicode/utf8"
)

// ColorMode controls how ANSI colors are emitted.
type ColorMode int

const (
	// ColorNone emits zero ANSI escape sequences (--no-color, NO_COLOR, TERM=dumb).
	ColorNone ColorMode = iota
	// Color256 uses ANSI 256-color SGR codes.
	Color256
	// ColorTrue uses 24-bit TrueColor SGR codes matching design/art/palette.json.
	ColorTrue
)

// Shape glyphs paired with every semantic color role so state is never conveyed
// by color alone (ISA-101 Law 5: monochrome SSH, NO_COLOR=1, CVD-safe).
const (
	GlyphActive       = "●"
	GlyphNeedsYou     = "▲"
	GlyphTrip         = "■"
	GlyphPaused       = "⏸"
	GlyphInputChanged = "◆"
	GlyphUnknown      = "░"
	GlyphEvidenced    = "✓"
	GlyphNear         = "△"
	GlyphProvider     = "◇"
	GlyphYours        = "○"
	GlyphGap          = "?"
	GlyphNominal      = "·"
	GlyphDrill        = "///"
)

// Exact RGB & ANSI-256 values extracted from design/art/palette.json and
// docs/superpowers/specs/2026-12-10-control-room-terminal-and-audit-slow-design.md.
const (
	ansiReset = "\x1b[0m"
	ansiBold  = "\x1b[1m"
	ansiDim   = "\x1b[2m"
	ansiRev   = "\x1b[7m"
)

type rgb struct {
	r, g, b uint8
	c256    uint8
}

var (
	colorGround   = rgb{0, 14, 35, 233}    // --plant-ground #000e23
	colorSurface  = rgb{9, 25, 48, 17}     // --plant-surface #091930
	colorLinework = rgb{37, 83, 117, 24}   // --plant-linework #255375
	colorCoreGlow = rgb{107, 216, 240, 81} // --plant-core-glow #6bd8f0 (Cherenkov cyan)
	colorScreen   = rgb{59, 149, 183, 73}  // --plant-screen #3b95b7
	colorNeedsYou = rgb{251, 194, 70, 221} // --plant-needs-you #fbc246 (warm amber)
	colorTrip     = rgb{219, 83, 95, 167}  // --plant-trip #db535f (trip red)
	colorSlate    = rgb{200, 216, 230, 252}
	colorMuted    = rgb{134, 159, 181, 245}
	colorDimSlate = rgb{94, 120, 144, 242}
)

// Palette styles strings according to the ISA-101 dark-board role hierarchy.
// When Mode == ColorNone, all styling methods return the input string unmodified
// with zero ANSI escape sequences.
type Palette struct {
	Mode ColorMode
}

// NewPalette constructs a Palette for the given ColorMode.
func NewPalette(mode ColorMode) Palette {
	return Palette{Mode: mode}
}

// DetectColorMode chooses ColorNone, Color256, or ColorTrue based on explicit
// --no-color flag and standard environment variables (NO_COLOR, TERM, COLORTERM).
func DetectColorMode(noColor bool, getenv func(string) string) ColorMode {
	if noColor {
		return ColorNone
	}
	if getenv != nil {
		// Per https://no-color.org/, any non-empty NO_COLOR disables ANSI color.
		if getenv("NO_COLOR") != "" {
			return ColorNone
		}
		term := strings.ToLower(strings.TrimSpace(getenv("TERM")))
		if term == "dumb" {
			return ColorNone
		}
		ct := strings.ToLower(strings.TrimSpace(getenv("COLORTERM")))
		if ct == "truecolor" || ct == "24bit" {
			return ColorTrue
		}
		if strings.Contains(term, "256color") || strings.Contains(term, "xterm") || strings.Contains(term, "tmux") || strings.Contains(term, "screen") {
			return Color256
		}
	}
	return ColorTrue
}

func (p Palette) fg(c rgb, prefix, s string) string {
	if p.Mode == ColorNone || s == "" {
		return s
	}
	switch p.Mode {
	case ColorTrue:
		return fmt.Sprintf("%s\x1b[38;2;%d;%d;%dm%s%s", prefix, c.r, c.g, c.b, s, ansiReset)
	default:
		return fmt.Sprintf("%s\x1b[38;5;%dm%s%s", prefix, c.c256, s, ansiReset)
	}
}

func (p Palette) fgBg(fg, bg rgb, prefix, s string) string {
	if p.Mode == ColorNone || s == "" {
		return s
	}
	switch p.Mode {
	case ColorTrue:
		return fmt.Sprintf("%s\x1b[38;2;%d;%d;%dm\x1b[48;2;%d;%d;%dm%s%s",
			prefix, fg.r, fg.g, fg.b, bg.r, bg.g, bg.b, s, ansiReset)
	default:
		return fmt.Sprintf("%s\x1b[38;5;%dm\x1b[48;5;%dm%s%s",
			prefix, fg.c256, bg.c256, s, ansiReset)
	}
}

// Slate styles nominal readable text (cool blue-grey).
func (p Palette) Slate(s string) string { return p.fg(colorSlate, "", s) }

// BoldSlate styles emphasized nominal labels.
func (p Palette) BoldSlate(s string) string { return p.fg(colorSlate, ansiBold, s) }

// Muted styles quiet secondary labels, paused states, and input-changed cues.
func (p Palette) Muted(s string) string { return p.fg(colorMuted, "", s) }

// Dim styles stale/unknown/unavailable hatched readouts.
func (p Palette) Dim(s string) string { return p.fg(colorDimSlate, ansiDim, s) }

// Linework styles structural box borders and instrument dividers.
func (p Palette) Linework(s string) string { return p.fg(colorLinework, "", s) }

// Cyan styles live active running work and verified runtime passing indicators ONLY.
func (p Palette) Cyan(s string) string { return p.fg(colorCoreGlow, "", s) }

// BoldCyan styles primary active running / core glow highlights ONLY.
func (p Palette) BoldCyan(s string) string { return p.fg(colorCoreGlow, ansiBold, s) }

// Screen styles secondary cyan instrumentation readouts.
func (p Palette) Screen(s string) string { return p.fg(colorScreen, "", s) }

// Amber styles human attention / decision needed / degraded cues ONLY.
func (p Palette) Amber(s string) string { return p.fg(colorNeedsYou, "", s) }

// BoldAmber styles emphasized human attention / decision needed tiles ONLY.
func (p Palette) BoldAmber(s string) string { return p.fg(colorNeedsYou, ansiBold, s) }

// Red styles faults, audit trips, policy/egress blocks, and active SCRAM/Spillage ONLY.
func (p Palette) Red(s string) string { return p.fg(colorTrip, "", s) }

// BoldRed styles critical trip / SCRAM banners ONLY.
func (p Palette) BoldRed(s string) string { return p.fg(colorTrip, ansiBold, s) }

// Selected highlights the currently focused row on the dark console surface.
func (p Palette) Selected(s string) string { return p.fgBg(colorSlate, colorSurface, ansiBold, s) }

// Drill styles drill plates with neutral reverse video — never trip red.
func (p Palette) Drill(s string) string {
	if p.Mode == ColorNone || s == "" {
		return s
	}
	return ansiRev + s + ansiReset
}

// StripANSI removes ANSI CSI SGR escape sequences from s.
func StripANSI(s string) string {
	if !strings.ContainsRune(s, '\x1b') {
		return s
	}
	var b strings.Builder
	b.Grow(len(s))
	for i := 0; i < len(s); {
		if s[i] == '\x1b' && i+1 < len(s) && s[i+1] == '[' {
			j := i + 2
			for j < len(s) && !((s[j] >= 'A' && s[j] <= 'Z') || (s[j] >= 'a' && s[j] <= 'z')) {
				j++
			}
			if j < len(s) {
				i = j + 1
				continue
			}
		}
		b.WriteByte(s[i])
		i++
	}
	return b.String()
}

// ContainsANSI reports whether s contains any ANSI escape prefix.
func ContainsANSI(s string) bool {
	return strings.ContainsRune(s, '\x1b')
}

// ContainsWarmOrTripANSI reports whether s contains the warm amber (#fbc246 / 221)
// or trip red (#db535f / 167) ANSI SGR sequences. Useful for testing ISA-101 Law 1
// (Dark Board / Management by Exception).
func ContainsWarmOrTripANSI(s string) bool {
	return strings.Contains(s, "\x1b[38;2;251;194;70m") ||
		strings.Contains(s, "\x1b[38;5;221m") ||
		strings.Contains(s, "\x1b[38;2;219;83;95m") ||
		strings.Contains(s, "\x1b[38;5;167m")
}

// VisibleWidth returns the display width of s after stripping ANSI escapes.
// Most control room glyphs are 1-column symbols; East Asian wide chars would be 2.
func VisibleWidth(s string) int {
	plain := StripANSI(s)
	return utf8.RuneCountInString(plain)
}

// PadRight pads s with trailing spaces to reach visible width w.
func PadRight(s string, w int) string {
	vw := VisibleWidth(s)
	if vw >= w {
		return s
	}
	return s + strings.Repeat(" ", w-vw)
}

// TruncatePlain trims a plain (non-ANSI) string to at most w runes, adding "…" if truncated.
func TruncatePlain(s string, w int) string {
	if w <= 0 {
		return ""
	}
	runes := []rune(s)
	if len(runes) <= w {
		return s
	}
	if w == 1 {
		return "…"
	}
	return string(runes[:w-1]) + "…"
}
