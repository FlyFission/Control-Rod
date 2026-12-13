package tui

import (
	"fmt"
	"io"
	"strings"
	"sync"

	"github.com/charmbracelet/x/vt"
)

// A session is a shell or coding agent running inside the room (plan step 10, design C: our
// own frame). The room keeps its top line; the session gets every other row, drawn from our
// own copy of its screen. Ctrl+] steps back to the room while the session keeps running, and
// Ctrl+] again goes back to it. Only the signed-in person types into it: keys reach it only
// from this terminal's keyboard.
type Session struct {
	What  string // "shell" or the agent's name
	Where string // folder name it runs in

	mu  sync.Mutex
	emu *vt.Emulator

	in      io.Writer     // the session's terminal input
	changed chan struct{} // its screen changed (cap 1)
	done    chan struct{} // it ended
	stop    func()        // ends it (hang up) and waits
	resize  func(cols, rows int)
}

// newSession wraps a running program's terminal in our own screen copy. out is what the
// program writes; in takes the keys. The copy's replies (cursor reports and the like) go back
// to the program as it asks for them.
func newSession(what, where string, cols, rows int, out io.Reader, in io.Writer) *Session {
	s := &Session{What: what, Where: where, emu: vt.NewEmulator(cols, rows), in: in,
		changed: make(chan struct{}, 1), done: make(chan struct{})}
	go func() {
		buf := make([]byte, 32*1024)
		for {
			n, err := out.Read(buf)
			if n > 0 {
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
	go func() { _, _ = io.Copy(in, s.emu) }()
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

// Type sends keys to the session as they were typed.
func (s *Session) Type(b []byte) {
	if len(b) > 0 {
		_, _ = s.in.Write(b)
	}
}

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
	_ = s.emu.Close()
}

// Label names the session for the room: "shell in Control-Rod".
func (s *Session) Label() string {
	if s.Where == "" {
		return s.What
	}
	return s.What + " in " + s.Where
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
