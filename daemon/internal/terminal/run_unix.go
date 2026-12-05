//go:build !windows

package terminal

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/creack/pty"
)

// Grace is how long a hung-up shell has to end before its process group is killed.
var Grace = 2 * time.Second

// writeQueue is how many inputs may wait for a shell that is not reading before reading stdin waits.
const writeQueue = 256

// Run starts cmd on a new pseudo-terminal of the given size, copies its output to out, applies the
// messages read from in, and returns the shell's exit code. When in ends first, the shell's whole
// process group is hung up and then killed.
func Run(cmd *exec.Cmd, cols, rows int, in io.Reader, out io.Writer, quit <-chan struct{}) (int, error) {
	if !ValidSize(cols, rows) {
		return 1, fmt.Errorf("terminal size %dx%d is out of range", cols, rows)
	}
	// pty.StartWithSize makes the shell a session leader with the terminal as its controlling
	// terminal, so its process group id is its pid and every job it starts is in that session.
	f, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
	if err != nil {
		return 1, fmt.Errorf("could not start the shell: %w", err)
	}
	pid := cmd.Process.Pid
	grace := Grace

	exited := make(chan struct{})
	stopping := make(chan struct{})
	var once sync.Once
	// stop hangs up the shell and closes its terminal. A shell that ignores the hang-up (trap '' HUP)
	// and keeps running gets Grace to end before its whole session is killed.
	stop := func() {
		once.Do(func() {
			close(stopping)
			_ = syscall.Kill(-pid, syscall.SIGHUP)
			_ = f.Close()
			go func() {
				select {
				case <-exited:
				case <-time.After(grace):
					killSession(pid)
				}
			}()
		})
	}
	if quit != nil {
		go func() {
			select {
			case <-quit:
				stop()
			case <-exited:
			}
		}()
	}

	copied := make(chan struct{})
	go func() {
		defer close(copied)
		_, _ = io.Copy(out, f)
	}()

	// Writes to the terminal can block while the shell is not reading, so they happen on their own
	// goroutine. When writeQueue inputs are waiting, reading stdin waits too, so the control plane
	// sees its pipe fill and tells the person the terminal is busy; nothing typed is dropped. Ending
	// never depends on stdin being read: quit (the helper's SIGTERM) stops the shell directly, and
	// stop closes the terminal, which ends a blocked write.
	writes := make(chan []byte, writeQueue)
	go func() {
		for b := range writes {
			if _, err := f.Write(b); err != nil {
				for range writes {
				}
				return
			}
		}
	}()

	go func() {
		defer close(writes)
		_ = ReadMessages(in, func(m Message) {
			if m.Input != nil {
				select {
				case writes <- []byte(*m.Input):
				case <-stopping:
				}
			}
			if len(m.Resize) == 2 && ValidSize(m.Resize[0], m.Resize[1]) {
				_ = pty.Setsize(f, &pty.Winsize{Cols: uint16(m.Resize[0]), Rows: uint16(m.Resize[1])})
			}
		})
		stop()
	}()

	waitErr := cmd.Wait()
	close(exited)
	// The shell has ended; give its output a moment to drain, then make sure nothing it left in its
	// process group keeps running.
	select {
	case <-copied:
	case <-time.After(500 * time.Millisecond):
	}
	stop()
	endGroup(pid, grace)
	code := 0
	if waitErr != nil {
		var exit *exec.ExitError
		if errors.As(waitErr, &exit) {
			code = exit.ExitCode()
			if code < 0 {
				code = 1
			}
		} else {
			return 1, waitErr
		}
	}
	return code, nil
}

// endGroup ends what is left of the shell's session. The shell's own process group was hung up
// already; jobs it started with job control sit in other groups of the same session, and a job
// started with nohup ignores the hang-up. So wait up to Grace for the group to go, then kill every
// process still in the session, then the group. The kernel does not reuse an id while a group or
// session still has members, so signalling them reaches only what this shell started.
func endGroup(pid int, grace time.Duration) {
	// A child the shell forked as it was hung up can be between fork and exec, or between joining
	// the session and showing in a process listing, for a moment: the session counts as empty only
	// when two looks 100 ms apart both find nothing.
	deadline := time.Now().Add(grace)
	emptyOnce := false
	for time.Now().Before(deadline) {
		empty := syscall.Kill(-pid, 0) != nil && len(sessionMembers(pid)) == 0
		if empty && emptyOnce {
			return
		}
		emptyOnce = empty
		time.Sleep(100 * time.Millisecond)
	}
	killSession(pid)
}

// killSession kills every process still in the shell's session, then its process group.
func killSession(pid int) {
	for _, p := range sessionMembers(pid) {
		_ = syscall.Kill(p, syscall.SIGKILL)
	}
	_ = syscall.Kill(-pid, syscall.SIGKILL)
}

// sessionMembers lists the processes in session sid, using pgrep (macOS and Linux both have it).
func sessionMembers(sid int) []int {
	out, err := exec.Command("pgrep", "-s", strconv.Itoa(sid)).Output()
	if err != nil {
		return nil
	}
	var pids []int
	for _, field := range strings.Fields(string(out)) {
		if p, err := strconv.Atoi(field); err == nil && p > 1 && p != os.Getpid() {
			pids = append(pids, p)
		}
	}
	return pids
}

// Supported reports whether this system can run a card terminal.
func Supported() bool { return true }
