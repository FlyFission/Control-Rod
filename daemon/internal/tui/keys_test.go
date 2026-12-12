package tui

import (
	"bytes"
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

func kinds(evs []KeyEvent) []KeyKind {
	var out []KeyKind
	for _, e := range evs {
		out = append(out, e.Kind)
	}
	return out
}

// Sequences and characters split across reads are held until whole.
func TestDecoderHoldsSplitInput(t *testing.T) {
	var d KeyDecoder
	if evs := d.Feed([]byte("\x1b[")); len(evs) != 0 || d.Pending() {
		t.Fatalf("half a sequence must wait (and never be timed out), got %v", kinds(evs))
	}
	if evs := d.Flush(); len(evs) != 0 {
		t.Fatalf("the quiet gap must not turn half a sequence into keys, got %v", kinds(evs))
	}
	if evs := d.Feed([]byte("A")); len(evs) != 1 || evs[0].Kind != KeyUp {
		t.Fatalf("want Up, got %v", kinds(evs))
	}
	é := []byte("é")
	if evs := d.Feed(é[:1]); len(evs) != 0 {
		t.Fatalf("half a character must wait, got %v", kinds(evs))
	}
	if evs := d.Flush(); len(evs) != 0 {
		t.Fatalf("the quiet gap must not drop half a character, got %v", kinds(evs))
	}
	if evs := d.Feed(é[1:]); len(evs) != 1 || evs[0].Rune != 'é' {
		t.Fatalf("want é, got %+v", evs)
	}
	// A lone Esc is only Esc once the quiet gap passes.
	if evs := d.Feed([]byte{0x1b}); len(evs) != 0 {
		t.Fatalf("lone Esc must wait, got %v", kinds(evs))
	}
	if evs := d.Flush(); len(evs) != 1 || evs[0].Kind != KeyEsc {
		t.Fatalf("Flush should give Esc, got %v", kinds(evs))
	}
	for in, want := range map[string]KeyKind{
		"\x1bOP": KeyF1, "\x1b[11~": KeyF1, "\x1bOQ": KeyF2, "\x1b[3~": KeyDelete,
		"\x1b[H": KeyHome, "\x1b[F": KeyEnd, "\x1b[1;5C": KeyRight, "\x1b[D": KeyLeft,
	} {
		if evs := d.Feed([]byte(in)); len(evs) != 1 || evs[0].Kind != want {
			t.Errorf("%q: got %v, want %v", in, kinds(evs), want)
		}
	}
	if evs := d.Feed([]byte{0x17, 0x1d}); len(evs) != 2 || evs[0].Kind != KeyCtrl || evs[0].Rune != 'w' || evs[1].Rune != ']' {
		t.Fatalf("Ctrl+W and Ctrl+] expected, got %+v", evs)
	}
}

// A bracketed paste arrives whole, even split over reads, and its line breaks never send.
func TestPasteArrivesWholeAndNeverSends(t *testing.T) {
	var d KeyDecoder
	evs := d.Feed([]byte("\x1b[200~fix the\r\nlogin"))
	evs = append(evs, d.Feed([]byte(" typo\x1b[20"))...)
	evs = append(evs, d.Feed([]byte("1~x"))...)
	if len(evs) != 2 || evs[0].Kind != KeyPaste || evs[1].Rune != 'x' {
		t.Fatalf("want one paste then x, got %+v", evs)
	}
	if evs[0].Text != "fix the\r\nlogin typo" {
		t.Fatalf("paste text %q", evs[0].Text)
	}
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.PromptMode = true
	st, act := Update(st, evs[0])
	if act.Kind != ActionNone || st.PromptBuffer != "fix the  login typo" {
		t.Fatalf("paste must insert cleaned text and not send: %q %v", st.PromptBuffer, act.Kind)
	}
}

func typeKeys(st AppState, keys ...KeyEvent) AppState {
	for _, k := range keys {
		st, _ = Update(st, k)
	}
	return st
}

func runes(s string) []KeyEvent {
	var out []KeyEvent
	for _, r := range s {
		out = append(out, KeyEvent{Kind: KeyRune, Rune: r})
	}
	return out
}

func TestPromptEditing(t *testing.T) {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	if !st.PromptMode {
		t.Fatal("the room opens ready to type (spec 3.8)")
	}
	st = typeKeys(st, runes("fix typo")...)
	st = typeKeys(st, KeyEvent{Kind: KeyLeft}, KeyEvent{Kind: KeyLeft}, KeyEvent{Kind: KeyLeft}, KeyEvent{Kind: KeyLeft})
	st = typeKeys(st, runes("the ")...)
	if st.PromptBuffer != "fix the typo" {
		t.Fatalf("insert at cursor: %q", st.PromptBuffer)
	}
	st = typeKeys(st, KeyEvent{Kind: KeyEnd}, KeyEvent{Kind: KeyCtrl, Rune: 'w'})
	if st.PromptBuffer != "fix the " {
		t.Fatalf("Ctrl+W: %q", st.PromptBuffer)
	}
	st = typeKeys(st, KeyEvent{Kind: KeyHome}, KeyEvent{Kind: KeyDelete})
	if st.PromptBuffer != "ix the " {
		t.Fatalf("Delete at start: %q", st.PromptBuffer)
	}
	st = typeKeys(st, KeyEvent{Kind: KeyRight}, KeyEvent{Kind: KeyCtrl, Rune: 'k'})
	if st.PromptBuffer != "i" {
		t.Fatalf("Ctrl+K: %q", st.PromptBuffer)
	}
	st = typeKeys(st, KeyEvent{Kind: KeyCtrl, Rune: 'u'})
	if st.PromptBuffer != "" {
		t.Fatalf("Ctrl+U: %q", st.PromptBuffer)
	}

	// Esc keeps the draft; Tab brings it back with the cursor at the end.
	st = typeKeys(st, runes("ship it")...)
	st = typeKeys(st, KeyEvent{Kind: KeyEsc})
	if st.PromptMode || st.PromptBuffer != "ship it" {
		t.Fatalf("Esc must keep the draft: mode=%v %q", st.PromptMode, st.PromptBuffer)
	}
	st = typeKeys(st, KeyEvent{Kind: KeyTab}, KeyEvent{Kind: KeyRune, Rune: '!'})
	if st.PromptBuffer != "ship it!" {
		t.Fatalf("draft should come back: %q", st.PromptBuffer)
	}
	// Ctrl+C clears the draft, and never quits.
	st, act := Update(st, KeyEvent{Kind: KeyCtrlC})
	if st.PromptBuffer != "" || act.Kind == ActionQuit {
		t.Fatalf("Ctrl+C in the prompt clears it: %q %v", st.PromptBuffer, act.Kind)
	}
	st = typeKeys(st, KeyEvent{Kind: KeyEsc})
	if _, act := Update(st, KeyEvent{Kind: KeyCtrlC}); act.Kind == ActionQuit {
		t.Fatal("Ctrl+C must not quit the room")
	}
	// An empty Enter does nothing.
	st = typeKeys(st, KeyEvent{Kind: KeyTab})
	if st2, act := Update(st, KeyEvent{Kind: KeyEnter}); act.Kind != ActionNone || !st2.PromptMode {
		t.Fatal("empty Enter does nothing")
	}
}

// A task that fails to send comes back in the prompt.
func TestFailedSendKeepsTheText(t *testing.T) {
	keys := make(chan []byte, 4)
	var out bytes.Buffer
	done := make(chan error, 1)
	sent := make(chan struct{})
	go func() {
		done <- Run(context.Background(), Config{
			Demo: true, NoColor: true, Width: 100, RefreshInterval: time.Hour, Now: fixedTime, Keys: keys,
			Dispatcher: func(context.Context, string, string) (DispatchResult, error) {
				defer close(sent)
				return DispatchResult{}, errors.New("API is down")
			},
		}, strings.NewReader(""), &out)
	}()
	keys <- []byte("fix the login typo\r")
	<-sent
	time.Sleep(100 * time.Millisecond)
	keys <- []byte("\x1b")
	time.Sleep(100 * time.Millisecond)
	keys <- []byte("q\r")
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), "Not sent (API is down). Press Enter to try again") {
		t.Fatalf("a failed send must say so:\n%s", out.String())
	}
	if !strings.Contains(StripANSI(out.String()), "fix the login typo") {
		t.Fatal("the text should be shown again")
	}
}

// Option-arrows on a Mac (Esc b, Esc f) are Alt keys, never Esc: Esc would leave the prompt
// and the next letters would act as room keys.
func TestOptionKeysAreAltNotEsc(t *testing.T) {
	var d KeyDecoder
	evs := d.Feed([]byte("\x1bb\x1bf\x1b\x7f"))
	if len(evs) != 3 || evs[0].Kind != KeyAlt || evs[0].Rune != 'b' || evs[1].Rune != 'f' || evs[2].Rune != 0x7f {
		t.Fatalf("want Alt+b, Alt+f, Alt+Backspace, got %+v", evs)
	}
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.PromptMode = true
	st = typeKeys(st, runes("fix the typo")...)
	st, _ = Update(st, evs[0]) // word left
	st, _ = Update(st, evs[0])
	if !st.PromptMode || st.PromptCursor != 4 {
		t.Fatalf("Option-Left should move a word left in the prompt: mode=%v cursor=%d", st.PromptMode, st.PromptCursor)
	}
	st, _ = Update(st, evs[1])
	if st.PromptCursor != 7 {
		t.Fatalf("Option-Right should move to the word end: cursor=%d", st.PromptCursor)
	}
	st, _ = Update(st, KeyEvent{Kind: KeyEnd})
	st, _ = Update(st, evs[2])
	if st.PromptBuffer != "fix the " {
		t.Fatalf("Option-Backspace should delete a word: %q", st.PromptBuffer)
	}
	// Outside the prompt an Alt key does nothing (it is never q, s or c).
	st.PromptMode = false
	if st2, act := Update(st, KeyEvent{Kind: KeyAlt, Rune: 'q'}); act.Kind != ActionNone || st2.Level != st.Level {
		t.Fatalf("Alt+q must not act: %+v", act)
	}
}

// A paste that starts in the same read as a hand-off key goes to the child whole (with
// its opening marker), and the room's decoder is clean when it comes back.
func TestHandOffTakesAPasteInProgress(t *testing.T) {
	var d KeyDecoder
	evs := d.Feed([]byte("s\x1b[200~echo hel"))
	if len(evs) != 1 || evs[0].Rune != 's' {
		t.Fatalf("want s, got %+v", evs)
	}
	if held := string(d.Held()); held != "\x1b[200~echo hel" {
		t.Fatalf("hand-off must carry the paste so far, got %q", held)
	}
	if evs := d.Feed([]byte("q")); len(evs) != 1 || evs[0].Kind != KeyRune || evs[0].Rune != 'q' {
		t.Fatalf("after a hand-off, q must be q again, got %+v", evs)
	}
	// Bytes that mean nothing to the room still come back, so a hand-off passes them on.
	evs = d.Feed([]byte("s\x1b[99x\x00"))
	var raw []byte
	for _, e := range evs[1:] {
		raw = append(raw, e.Raw...)
	}
	if string(raw) != "\x1b[99x\x00" {
		t.Fatalf("unread bytes lost: %q", raw)
	}
}
