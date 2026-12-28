//go:build !windows

package tui

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/creack/pty"
)

// StartSession runs argv in dir on a terminal of its own, cols × rows, inside the room's frame.
func StartSession(argv []string, dir, what string, cols, rows int) (*Session, error) {
	cmd := exec.Command(argv[0], argv[1:]...)
	if dir != "" {
		if st, err := os.Stat(dir); err == nil && st.IsDir() {
			cmd.Dir = dir
		}
	}
	for _, v := range os.Environ() {
		if !strings.HasPrefix(v, "CONTROLROD_CHAT_TOKEN=") {
			cmd.Env = append(cmd.Env, v)
		}
	}
	cmd.Env = append(cmd.Env, "CONTROLROD_SESSION=1")
	f, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: uint16(max(1, cols)), Rows: uint16(max(1, rows))})
	if err != nil {
		return nil, err
	}
	where := cmd.Dir
	if where == "" {
		where, _ = os.Getwd()
	}
	s := newSession(what, filepath.Base(where), cols, rows, f, f)
	s.resize = func(c, r int) { _ = pty.Setsize(f, &pty.Winsize{Cols: uint16(c), Rows: uint16(r)}) }
	exited := make(chan struct{})
	go func() {
		_ = cmd.Wait()
		close(exited)
		// Its last output is read before it counts as ended; a child left running in the
		// background can hold the terminal open, so the wait is short.
		time.Sleep(50 * time.Millisecond)
		_ = f.Close()
		close(s.done)
	}()
	s.stop = func() {
		select {
		case <-exited:
		default:
			// The session leads its own process group (a new session on its own terminal):
			// the hang-up goes to the whole group, then a kill if it is still there.
			pid := cmd.Process.Pid
			_ = syscall.Kill(-pid, syscall.SIGHUP)
			select {
			case <-exited:
			case <-time.After(2 * time.Second):
				_ = syscall.Kill(-pid, syscall.SIGKILL)
				<-exited
			}
			_ = f.Close() // hangs up the terminal, which reaches jobs in other groups too
		}
		<-s.done
	}
	return s, nil
}

// sessionTerminalMode puts the keyboard in raw mode for a session (every key as typed) and
// returns how to put it back.
func sessionTerminalMode(in *os.File) func() {
	saved, err := sttyOutput(in, "-g")
	_, _ = sttyOutput(in, "raw", "-echo")
	return func() {
		if err == nil && saved != "" {
			_, _ = sttyOutput(in, saved)
		}
	}
}
