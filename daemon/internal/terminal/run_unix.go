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
	// pty.StartWithSize gives the shell the terminal's other end as its stdin.
	tty := ""
	if t, ok := cmd.Stdin.(*os.File); ok {
		tty = strings.TrimPrefix(t.Name(), "/dev/")
	}
	sess := &session{pid: pid, tty: tty, known: map[int]bool{}}
	sess.look()

	exited := make(chan struct{})
	stopping := make(chan struct{})
	var once sync.Once
	// stop hangs up the shell and closes its terminal. A shell that ignores the hang-up (trap '' HUP)
	// and keeps running gets Grace to end before its whole session is killed.
	stop := func() {
		once.Do(func() {
			close(stopping)
			// Note who is on the terminal while it is still open: once it closes, a process left
			// on it may no longer show as on it, and on macOS a session whose leader has ended may
			// not be listed by its id.
			sess.look()
			// From here on, look by session and parentage only: once the terminal closes, the
			// system may give its name to the next terminal opened (End, then Start again at
			// once), and a look by name would take that new shell for one of this one's.
			sess.dropTTY()
			_ = syscall.Kill(-pid, syscall.SIGHUP)
			_ = f.Close()
			go func() {
				select {
				case <-exited:
				case <-time.After(grace):
					sess.kill()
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
	sess.look()
	endGroup(sess, grace)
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
func endGroup(s *session, grace time.Duration) {
	// A child the shell forked as it was hung up can be between fork and exec, or between joining
	// the session and showing in a process listing, for a moment: the session counts as empty only
	// when two looks 100 ms apart both find nothing.
	deadline := time.Now().Add(grace)
	emptyOnce := false
	for time.Now().Before(deadline) {
		empty := syscall.Kill(-s.pid, 0) != nil && len(s.alive()) == 0
		if empty && emptyOnce {
			return
		}
		emptyOnce = empty
		time.Sleep(100 * time.Millisecond)
	}
	s.kill()
}

// session is what one shell started: its session and the processes seen on its terminal.
type session struct {
	pid   int
	tty   string
	mu    sync.Mutex
	known map[int]bool
}

// dropTTY stops look from listing by the terminal's name (see Run: the name is about to be freed).
func (s *session) dropTTY() {
	s.mu.Lock()
	s.tty = ""
	s.mu.Unlock()
}

// look lists the shell's session and its terminal now, and remembers every process it finds.
func (s *session) look() []int {
	found := pgrep("-s", strconv.Itoa(s.pid))
	s.mu.Lock()
	tty := s.tty
	s.mu.Unlock()
	if tty != "" {
		found = append(found, pgrep("-t", tty)...)
	}
	// The shell's descendants too: listing by session or terminal is not reliable on every system,
	// but parentage is, while the shell lives.
	found = append(found, descendants(s.pid)...)
	s.mu.Lock()
	for _, p := range found {
		s.known[p] = true
	}
	s.mu.Unlock()
	return found
}

// alive is every process of the session still running: those listed now and those seen before.
func (s *session) alive() []int {
	s.look()
	return s.aliveKnown()
}

// aliveKnown is every remembered process still running, without looking again.
func (s *session) aliveKnown() []int {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []int
	for p := range s.known {
		if syscall.Kill(p, 0) == nil && !zombie(p) {
			out = append(out, p)
		}
	}
	return out
}

// kill kills every process of the session still running, then the shell's process group.
func (s *session) kill() {
	for _, p := range s.alive() {
		_ = syscall.Kill(p, syscall.SIGKILL)
	}
	_ = syscall.Kill(-s.pid, syscall.SIGKILL)
	// SIGKILL is delivered at once but a process takes a moment to go; wait so that "ended" is true
	// when Run returns.
	for deadline := time.Now().Add(time.Second); time.Now().Before(deadline) && len(s.aliveKnown()) > 0; {
		time.Sleep(20 * time.Millisecond)
	}
}

// descendants lists every process below pid, from one ps listing of all processes.
func descendants(pid int) []int {
	out, err := exec.Command("ps", "-A", "-o", "pid=,ppid=").Output()
	if err != nil {
		return nil
	}
	children := map[int][]int{}
	for _, line := range strings.Split(string(out), "\n") {
		f := strings.Fields(line)
		if len(f) != 2 {
			continue
		}
		c, err1 := strconv.Atoi(f[0])
		p, err2 := strconv.Atoi(f[1])
		if err1 == nil && err2 == nil {
			children[p] = append(children[p], c)
		}
	}
	var found []int
	queue := []int{pid}
	for len(queue) > 0 && len(found) < 10000 {
		p := queue[0]
		queue = queue[1:]
		for _, c := range children[p] {
			if c > 1 && c != os.Getpid() {
				found = append(found, c)
				queue = append(queue, c)
			}
		}
	}
	return found
}

// zombie reports whether p has ended and only waits for its parent to collect it.
func zombie(p int) bool {
	out, err := exec.Command("ps", "-o", "stat=", "-p", strconv.Itoa(p)).Output()
	return err == nil && strings.HasPrefix(strings.TrimSpace(string(out)), "Z")
}

// pgrep lists the processes matching the flags (macOS and Linux both have pgrep).
func pgrep(args ...string) []int {
	out, err := exec.Command("pgrep", args...).Output()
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
