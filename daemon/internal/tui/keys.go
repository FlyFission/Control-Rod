package tui

import (
	"strings"
	"unicode/utf8"
)

// KeyDecoder turns keyboard bytes into keys across reads: an escape sequence or a UTF-8
// character split over two reads is held until it is whole, and a bracketed paste arrives
// as one KeyPaste. A lone Esc is ambiguous (it may start a sequence), so it waits for the
// next read or for Flush, which the runner calls after a short quiet gap. Nothing else is
// ever resolved by the timer: a half-read sequence or character waits for its next byte.
// Every byte comes back on some event (KeyNone for bytes that mean nothing here), so a
// hand-off can pass on exactly what was typed.
type KeyDecoder struct {
	pending []byte
	pasting bool
	paste   []byte
}

const (
	pasteStart = "\x1b[200~"
	pasteEnd   = "\x1b[201~"
)

// Feed decodes b (after anything held from earlier reads). Each event carries the raw
// bytes it came from, so keys typed after a hand-off can be passed on untouched.
func (d *KeyDecoder) Feed(b []byte) []KeyEvent {
	buf := append(d.pending, b...)
	d.pending = nil
	var out []KeyEvent
	for len(buf) > 0 {
		if d.pasting {
			i := strings.Index(string(buf), pasteEnd)
			if i < 0 {
				// Hold a tail that could be the start of the end marker.
				keep := partialSuffix(buf, pasteEnd)
				d.paste = append(d.paste, buf[:len(buf)-keep]...)
				d.pending = append(d.pending, buf[len(buf)-keep:]...)
				return out
			}
			d.paste = append(d.paste, buf[:i]...)
			raw := append([]byte(pasteStart), d.paste...)
			raw = append(raw, pasteEnd...)
			out = append(out, KeyEvent{Kind: KeyPaste, Text: string(d.paste), Raw: raw})
			d.pasting, d.paste = false, nil
			buf = buf[i+len(pasteEnd):]
			continue
		}
		ev, n, incomplete := decodeOne(buf)
		if incomplete {
			d.pending = append(d.pending, buf...)
			return out
		}
		if ev.Kind == keyPasteStart {
			d.pasting = true
			buf = buf[n:]
			continue
		}
		ev.Raw = append([]byte(nil), buf[:n]...)
		out = append(out, ev)
		buf = buf[n:]
	}
	return out
}

// Pending reports whether a lone Esc is waiting for the quiet gap.
func (d *KeyDecoder) Pending() bool {
	return !d.pasting && len(d.pending) == 1 && d.pending[0] == 0x1b
}

// Flush resolves a lone Esc after a quiet gap. Anything else held keeps waiting for its
// next byte: a half-read sequence never turns into Esc plus typed letters.
func (d *KeyDecoder) Flush() []KeyEvent {
	if !d.Pending() {
		return nil
	}
	d.pending = nil
	return []KeyEvent{{Kind: KeyEsc, Raw: []byte{0x1b}}}
}

// Held returns every byte not yet given out as an event (a paste in progress with its
// opening marker, and anything half-read) for passing on to a child at hand-off, and
// resets the decoder.
func (d *KeyDecoder) Held() []byte {
	var held []byte
	if d.pasting {
		held = append(append([]byte(pasteStart), d.paste...), d.pending...)
	} else {
		held = append(held, d.pending...)
	}
	*d = KeyDecoder{}
	return held
}

const keyPasteStart KeyKind = -1

var ctrlKeys = map[byte]rune{
	0x01: 'a', 0x02: 'b', 0x04: 'd', 0x05: 'e', 0x06: 'f', 0x0b: 'k', 0x0c: 'l',
	0x0e: 'n', 0x10: 'p', 0x12: 'r', 0x15: 'u', 0x17: 'w', 0x1d: ']',
}

// decodeOne reads one key from the front of b. incomplete means b ends inside a key.
func decodeOne(b []byte) (KeyEvent, int, bool) {
	switch c := b[0]; {
	case c == 0x03:
		return KeyEvent{Kind: KeyCtrlC}, 1, false
	case c == '\r' || c == '\n':
		return KeyEvent{Kind: KeyEnter}, 1, false
	case c == '\t':
		return KeyEvent{Kind: KeyTab}, 1, false
	case c == 0x7f || c == 0x08:
		return KeyEvent{Kind: KeyBackspace}, 1, false
	case c == 0x1b:
		return decodeEscape(b)
	case c < 0x20:
		if r, ok := ctrlKeys[c]; ok {
			return KeyEvent{Kind: KeyCtrl, Rune: r}, 1, false
		}
		return KeyEvent{Kind: KeyNone}, 1, false
	}
	if !utf8.FullRune(b) {
		return KeyEvent{}, 0, true
	}
	r, size := utf8.DecodeRune(b)
	if r == utf8.RuneError && size == 1 {
		return KeyEvent{Kind: KeyNone}, 1, false
	}
	return KeyEvent{Kind: KeyRune, Rune: r}, size, false
}

func decodeEscape(b []byte) (KeyEvent, int, bool) {
	if len(b) == 1 {
		return KeyEvent{}, 0, true // wait: Esc or the start of a sequence
	}
	switch b[1] {
	case '[':
		// CSI: parameters 0x30-0x3f, intermediates 0x20-0x2f, final 0x40-0x7e.
		i := 2
		for i < len(b) && b[i] >= 0x20 && b[i] <= 0x3f {
			i++
		}
		if i >= len(b) {
			return KeyEvent{}, 0, true
		}
		if b[i] < 0x40 || b[i] > 0x7e {
			return KeyEvent{Kind: KeyNone}, i, false
		}
		params, final := string(b[2:i]), b[i]
		n := i + 1
		switch final {
		case 'A':
			return KeyEvent{Kind: KeyUp}, n, false
		case 'B':
			return KeyEvent{Kind: KeyDown}, n, false
		case 'C':
			return KeyEvent{Kind: KeyRight}, n, false
		case 'D':
			return KeyEvent{Kind: KeyLeft}, n, false
		case 'H':
			return KeyEvent{Kind: KeyHome}, n, false
		case 'F':
			return KeyEvent{Kind: KeyEnd}, n, false
		case 'Z':
			return KeyEvent{Kind: KeyBackTab}, n, false
		case '~':
			switch strings.SplitN(params, ";", 2)[0] {
			case "1", "7":
				return KeyEvent{Kind: KeyHome}, n, false
			case "4", "8":
				return KeyEvent{Kind: KeyEnd}, n, false
			case "3":
				return KeyEvent{Kind: KeyDelete}, n, false
			case "5":
				return KeyEvent{Kind: KeyPageUp}, n, false
			case "6":
				return KeyEvent{Kind: KeyPageDown}, n, false
			case "11":
				return KeyEvent{Kind: KeyF1}, n, false
			case "12":
				return KeyEvent{Kind: KeyF2}, n, false
			case "200":
				return KeyEvent{Kind: keyPasteStart}, n, false
			}
		}
		return KeyEvent{Kind: KeyNone}, n, false
	case 'O':
		if len(b) < 3 {
			return KeyEvent{}, 0, true
		}
		switch b[2] {
		case 'A':
			return KeyEvent{Kind: KeyUp}, 3, false
		case 'B':
			return KeyEvent{Kind: KeyDown}, 3, false
		case 'C':
			return KeyEvent{Kind: KeyRight}, 3, false
		case 'D':
			return KeyEvent{Kind: KeyLeft}, 3, false
		case 'H':
			return KeyEvent{Kind: KeyHome}, 3, false
		case 'F':
			return KeyEvent{Kind: KeyEnd}, 3, false
		case 'P':
			return KeyEvent{Kind: KeyF1}, 3, false
		case 'Q':
			return KeyEvent{Kind: KeyF2}, 3, false
		}
		return KeyEvent{Kind: KeyNone}, 3, false
	case 0x1b:
		// Esc pressed twice: the first is a plain Esc.
		return KeyEvent{Kind: KeyEsc}, 1, false
	}
	// Esc then a character in the same read: Alt/Option with that key (Terminal.app sends
	// Option-Left as Esc b). It is never read as Esc, which would leave the prompt.
	if b[1] == 0x7f || b[1] == 0x08 {
		return KeyEvent{Kind: KeyAlt, Rune: 0x7f}, 2, false
	}
	if b[1] < 0x20 {
		return KeyEvent{Kind: KeyEsc}, 1, false
	}
	if !utf8.FullRune(b[1:]) {
		return KeyEvent{}, 0, true
	}
	r, size := utf8.DecodeRune(b[1:])
	return KeyEvent{Kind: KeyAlt, Rune: r}, 1 + size, false
}

// partialSuffix is how many trailing bytes of b could begin marker.
func partialSuffix(b []byte, marker string) int {
	for k := min(len(b), len(marker)-1); k > 0; k-- {
		if string(b[len(b)-k:]) == marker[:k] {
			return k
		}
	}
	return 0
}

// cleanPaste makes pasted text fit the one-line prompt: line breaks and tabs become
// spaces and other control characters are dropped, so a paste can never send or run.
func cleanPaste(s string) string {
	var b strings.Builder
	for _, r := range s {
		switch {
		case r == '\r' || r == '\n' || r == '\t':
			b.WriteRune(' ')
		case r < 0x20 || r == 0x7f:
		default:
			b.WriteRune(r)
		}
	}
	return b.String()
}
