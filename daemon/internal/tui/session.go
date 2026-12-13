package tui

import (
	"fmt"
	"io"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/charmbracelet/x/vt"
)

// A session is a shell or coding agent running inside the room (plan step 10, design C: our
// own frame). The room keeps its top line; the session gets every other row, drawn from our
// own copy of its screen. Ctrl+] steps back to the room while the session keeps running, and
// Ctrl+] again goes back to it. Only the signed-in person types into it: keys reach it only
// from this terminal's keyboard.
type Session struct {
	What  string // "shell", the agent's name, or "card shell"
	Where string // folder name it runs in, or the card's title
	Keeps bool   // a card's shell: it keeps running in the app when the room lets go of it

	noteMu sync.Mutex
	note   string
	noteAt time.Time

	mu  sync.Mutex
	emu *vt.Emulator

	in      *inputQueue   // keys and the screen copy's replies, written in order off the loop
	modes   *modeTracker  // terminal modes the program asked for, passed on while it has the window
	changed chan struct{} // its screen changed (cap 1)
	done    chan struct{} // it ended
	stop    func()        // ends it (hang up) and waits
	resize  func(cols, rows int)
	// answers carries the screen copy's replies when they must not count as typing (a card
	// shell, which another view may be typing into); nil sends them with the keys.
	answers *inputQueue
}

// newSession wraps a running program's terminal in our own screen copy. out is what the
// program writes; in takes the keys. The copy's replies (cursor reports and the like) go back
// to the program as it asks for them.
func newSession(what, where string, cols, rows int, out io.Reader, in io.Writer) *Session {
	return newSessionWith(what, where, cols, rows, out, in, nil)
}

// newSessionWith is newSession with the screen copy's replies sent to answers, apart from
// the keys, when answers is not nil.
func newSessionWith(what, where string, cols, rows int, out io.Reader, in, answers io.Writer) *Session {
	s := &Session{What: what, Where: where, emu: vt.NewEmulator(cols, rows), in: newInputQueue(in),
		modes: &modeTracker{}, changed: make(chan struct{}, 1), done: make(chan struct{})}
	replies := s.in
	if answers != nil {
		s.answers = newInputQueue(answers)
		replies = s.answers
	}
	go func() {
		buf := make([]byte, 32*1024)
		for {
			n, err := out.Read(buf)
			if n > 0 {
				s.modes.scan(buf[:n])
				s.mu.Lock()
				_, _ = s.emu.Write(buf[:n])
				s.mu.Unlock()
				s.mark()
			}
			if err != nil {
				return
			}
		}
	}()
	// The screen copy's replies (cursor reports and the like) are read at once into the queue,
	// so writing to the copy never waits on the program reading its input.
	go func() {
		buf := make([]byte, 4096)
		for {
			n, err := s.emu.Read(buf)
			if n > 0 {
				replies.put(buf[:n])
			}
			if err != nil {
				return
			}
		}
	}()
	return s
}

func (s *Session) mark() {
	select {
	case s.changed <- struct{}{}:
	default:
	}
}

// Changed is signalled when the session's screen changes.
func (s *Session) Changed() <-chan struct{} { return s.changed }

// Done is closed when the session ends.
func (s *Session) Done() <-chan struct{} { return s.done }

// Type sends keys to the session as they were typed. It never waits: a program that is not
// reading its input cannot hold up the room.
func (s *Session) Type(b []byte) {
	if s.modes.mouse() {
		b = shiftMouse(b)
	}
	s.in.put(b)
}

// shiftMouse moves mouse reports up one row, past the room's top line, so a click lands where
// the program drew; a click on the top line itself is not passed on.
func shiftMouse(b []byte) []byte {
	var out []byte
	for i := 0; i < len(b); {
		// SGR form: ESC [ < button ; x ; y (M or m)
		if i+2 < len(b) && b[i] == 0x1b && b[i+1] == '[' && b[i+2] == '<' {
			j := i + 3
			for j < len(b) && b[j] != 'M' && b[j] != 'm' {
				j++
			}
			if j < len(b) {
				parts := strings.Split(string(b[i+3:j]), ";")
				if len(parts) == 3 {
					if y, err := strconv.Atoi(parts[2]); err == nil {
						if y > 1 {
							out = append(out, fmt.Sprintf("\x1b[<%s;%s;%d%c", parts[0], parts[1], y-1, b[j])...)
						}
						i = j + 1
						continue
					}
				}
			}
		}
		// Classic form: ESC [ M button x y, each byte offset by 32.
		if i+5 < len(b) && b[i] == 0x1b && b[i+1] == '[' && b[i+2] == 'M' {
			if b[i+5] > 33 {
				out = append(out, 0x1b, '[', 'M', b[i+3], b[i+4], b[i+5]-1)
			}
			i += 6
			continue
		}
		out = append(out, b[i])
		i++
	}
	return out
}

// Modes is the escape text that puts the real terminal in the modes the program asked for
// (bracketed paste, cursor keys, mouse), or back out of them when off is set.
func (s *Session) Modes(off bool) string { return s.modes.escape(off) }

// Resize gives the session a new size.
func (s *Session) Resize(cols, rows int) {
	if cols <= 0 || rows <= 0 {
		return
	}
	s.mu.Lock()
	s.emu.Resize(cols, rows)
	s.mu.Unlock()
	if s.resize != nil {
		s.resize(cols, rows)
	}
	s.mark()
}

// End hangs the session up and waits for it.
func (s *Session) End() {
	if s.stop != nil {
		s.stop()
	}
	s.in.close()
	if s.answers != nil {
		s.answers.close()
	}
	_ = s.emu.Close()
}

// Label names the session for the room: "shell in Control-Rod", "card shell of Fix the login".
func (s *Session) Label() string {
	switch {
	case s.Where == "":
		return s.What
	case s.Keeps:
		return s.What + " of " + s.Where
	}
	return s.What + " in " + s.Where
}

func (s *Session) setNote(text string) {
	s.noteMu.Lock()
	s.note, s.noteAt = text, time.Now()
	s.noteMu.Unlock()
	s.mark()
}

// Note is a short line from the other end (where the typing went), for a few seconds after it came.
func (s *Session) Note() string {
	s.noteMu.Lock()
	defer s.noteMu.Unlock()
	if s.note == "" || time.Since(s.noteAt) > 8*time.Second {
		return ""
	}
	return s.note
}

// screen is the session's rows and where its cursor is (hidden when the program hid it).
func (s *Session) screen() (lines []string, x, y int, hidden bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	lines = strings.Split(s.emu.Render(), "\n")
	pos := s.emu.CursorPosition()
	return lines, pos.X, pos.Y, s.emu.CursorHidden()
}

// FramedTopLine is the room's line above a session: where you are, what needs you, the way back.
func FramedTopLine(s *Session, a Attention, width int) string {
	parts := []string{" CONTROL ROD ▸ " + s.Label()}
	if n := s.Note(); n != "" {
		parts = append(parts, n)
	}
	switch {
	case a.Scram:
		parts = append(parts, "■ SCRAM")
	case a.Known && a.NeedsYou > 0:
		parts = append(parts, fmt.Sprintf("▲ %d need you", a.NeedsYou))
	}
	parts = append(parts, "Ctrl+] room ")
	line := strings.Join(parts, " · ")
	if VisibleWidth(line) > width {
		line = TruncatePlain(line, width)
	}
	return PadRight(line, width)
}

// FramedFrame is the whole window while a session has it: the top line in reverse video, then
// the session's own screen, then its cursor. It is one write, inside a synchronized update.
func FramedFrame(s *Session, a Attention, width, height int) string {
	var b strings.Builder
	b.WriteString("\x1b[?2026h\x1b[?25l\x1b[H\x1b[0m\x1b[7m")
	b.WriteString(FramedTopLine(s, a, width))
	b.WriteString("\x1b[0m")
	lines, x, y, hidden := s.screen()
	for i := 0; i < height-1; i++ {
		fmt.Fprintf(&b, "\x1b[%d;1H\x1b[0m\x1b[2K", i+2)
		if i < len(lines) {
			b.WriteString(lines[i])
		}
	}
	fmt.Fprintf(&b, "\x1b[0m\x1b[%d;%dH", y+2, x+1)
	if !hidden {
		b.WriteString("\x1b[?25h")
	}
	b.WriteString("\x1b[?2026l")
	return b.String()
}

// splitAtEscape cuts keys at the first Ctrl+] (the way back to the room): what goes to the
// session, and what the room reads after it. found says whether there was one.
func splitAtEscape(b []byte) (toSession, toRoom []byte, found bool) {
	for i, c := range b {
		if c == 0x1d {
			return b[:i], b[i+1:], true
		}
	}
	return b, nil, false
}

// inputQueue writes to the program's terminal from its own goroutine, in order, so neither
// the room's loop nor the screen copy ever blocks on a program that stopped reading. It holds
// at most maxQueued bytes; past that a paste is cut rather than the room frozen.
type inputQueue struct {
	mu     sync.Mutex
	cond   *sync.Cond
	buf    []byte
	closed bool
}

const maxQueued = 8 << 20

func newInputQueue(w io.Writer) *inputQueue {
	q := &inputQueue{}
	q.cond = sync.NewCond(&q.mu)
	go func() {
		for {
			q.mu.Lock()
			for len(q.buf) == 0 && !q.closed {
				q.cond.Wait()
			}
			if q.closed {
				q.mu.Unlock()
				return
			}
			b := q.buf
			q.buf = nil
			q.mu.Unlock()
			if _, err := w.Write(b); err != nil {
				return
			}
		}
	}()
	return q
}

func (q *inputQueue) put(b []byte) {
	if len(b) == 0 {
		return
	}
	q.mu.Lock()
	switch {
	case q.closed:
	case len(q.buf)+len(b) <= maxQueued:
		q.buf = append(q.buf, b...)
		q.cond.Signal()
	case strings.Contains(string(b), "\x1b[201~"):
		// A paste cut short still ends, so the program does not wait in paste mode.
		q.buf = append(q.buf, "\x1b[201~"...)
		q.cond.Signal()
	}
	q.mu.Unlock()
}

func (q *inputQueue) close() {
	q.mu.Lock()
	q.closed = true
	q.cond.Broadcast()
	q.mu.Unlock()
}

// modeTracker follows the private modes a program turns on and off that change what the
// real terminal sends: bracketed paste (2004), cursor keys (1) and mouse reports.
type modeTracker struct {
	mu   sync.Mutex
	on   map[int]bool
	tail []byte
}

var forwardedModes = []int{1, 1000, 1002, 1003, 1006, 2004}

func (m *modeTracker) scan(b []byte) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.on == nil {
		m.on = map[int]bool{}
	}
	data := append(m.tail, b...)
	for i := 0; i+3 < len(data); i++ {
		if data[i] != 0x1b || data[i+1] != '[' || data[i+2] != '?' {
			continue
		}
		j := i + 3
		var nums []int
		n, have := 0, false
		for ; j < len(data); j++ {
			c := data[j]
			if c >= '0' && c <= '9' {
				n, have = n*10+int(c-'0'), true
				continue
			}
			if c == ';' {
				nums = append(nums, n)
				n, have = 0, false
				continue
			}
			break
		}
		if j >= len(data) {
			break // finished in the next read
		}
		if have {
			nums = append(nums, n)
		}
		if c := data[j]; c == 'h' || c == 'l' {
			for _, x := range nums {
				for _, f := range forwardedModes {
					if x == f {
						m.on[x] = c == 'h'
					}
				}
			}
		}
		i = j
	}
	// Keep a short tail in case a sequence is cut between reads.
	k := len(data) - 24
	if k < 0 {
		k = 0
	}
	if i := strings.LastIndexByte(string(data[k:]), 0x1b); i >= 0 {
		m.tail = append([]byte(nil), data[k+i:]...)
	} else {
		m.tail = nil
	}
}

// mouse says whether the program asked for mouse reports.
func (m *modeTracker) mouse() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.on[1000] || m.on[1002] || m.on[1003]
}

func (m *modeTracker) escape(off bool) string {
	m.mu.Lock()
	defer m.mu.Unlock()
	var b strings.Builder
	for _, f := range forwardedModes {
		v, seen := m.on[f]
		switch {
		case !seen:
		case v && !off:
			fmt.Fprintf(&b, "\x1b[?%dh", f)
		default:
			fmt.Fprintf(&b, "\x1b[?%dl", f)
		}
	}
	return b.String()
}
