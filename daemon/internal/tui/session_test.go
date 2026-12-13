//go:build !windows

package tui

import (
	"strings"
	"testing"
	"time"
)

func waitScreen(t *testing.T, s *Session, want string) {
	t.Helper()
	deadline := time.After(5 * time.Second)
	for {
		lines, _, _, _ := s.screen()
		if strings.Contains(StripANSI(strings.Join(lines, "\n")), want) {
			return
		}
		select {
		case <-s.Changed():
		case <-time.After(50 * time.Millisecond):
		case <-deadline:
			t.Fatalf("never showed %q:\n%s", want, strings.Join(lines, "\n"))
		}
	}
}

// A session runs on its own terminal inside the frame, takes keys, follows a resize and ends.
func TestSessionRunsInsideTheFrame(t *testing.T) {
	t.Setenv("PS1", "$ ")
	s, err := StartSession([]string{"/bin/sh"}, t.TempDir(), "shell", 60, 10)
	if err != nil {
		t.Fatal(err)
	}
	defer s.End()
	s.Type([]byte("echo framed-$((40+2))\r"))
	waitScreen(t, s, "framed-42")
	s.Resize(70, 12)
	s.Type([]byte("stty size\r"))
	waitScreen(t, s, "12 70")
	if !strings.HasPrefix(s.Label(), "shell in ") {
		t.Fatalf("label: %q", s.Label())
	}
	s.Type([]byte("exit\r"))
	select {
	case <-s.Done():
	case <-time.After(5 * time.Second):
		t.Fatal("exit ends the session")
	}
}

// End hangs up a session that is still running.
func TestSessionEndHangsUp(t *testing.T) {
	s, err := StartSession([]string{"/bin/sh", "-c", "sleep 30"}, "", "shell", 40, 5)
	if err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	s.End()
	if time.Since(start) > 3*time.Second {
		t.Fatal("End waits too long")
	}
	select {
	case <-s.Done():
	default:
		t.Fatal("ended")
	}
}

// The frame: our top line in reverse video on row 1, the session's screen below it.
func TestFramedFrame(t *testing.T) {
	t.Setenv("PS1", "$ ")
	s, err := StartSession([]string{"/bin/sh"}, "", "shell", 80, 23)
	if err != nil {
		t.Fatal(err)
	}
	defer s.End()
	s.Type([]byte("echo inside\r"))
	waitScreen(t, s, "inside")
	f := FramedFrame(s, Attention{Known: true, NeedsYou: 2}, 80, 24)
	if !strings.HasPrefix(f, "\x1b[?2026h") || !strings.HasSuffix(f, "\x1b[?2026l") {
		t.Fatal("one synchronized write")
	}
	if !strings.Contains(f, "\x1b[7m CONTROL ROD ▸ shell in ") || !strings.Contains(f, "▲ 2 need you · Ctrl+] room") {
		t.Fatalf("top line: %q", f[:200])
	}
	if !strings.Contains(f, "\x1b[2;1H") || strings.Contains(f, "\x1b[25;1H") {
		t.Fatal("the session gets rows 2 to 24 only")
	}
}
