//go:build unix

package runner

import (
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// strays follows the processes a run started that may leave its process group. In process group
// mode (macOS, and Linux without a user systemd) a stop signals the run's group, but a child that
// starts its own session (Node's spawn with detached: true, setsid, a daemonising helper) is no
// longer in it, and lived on after its run ended, in one case for days (#441). The card terminal
// follows its shell's descendants the same way (internal/terminal/run_unix.go).
//
// While the run lives, look lists the descendants of the run's leader, of every member of its
// group and of every process seen before, and remembers each one with its start time. end kills
// those still running whose start time still matches, so an id the system has since given to
// another process is never signalled.
type strays struct {
	leader, pgid int
	mu           sync.Mutex
	seen         map[int]string
}

func newStrays(leader, pgid int) *strays {
	return &strays{leader: leader, pgid: pgid, seen: map[int]string{}}
}

// follow looks every interval until done closes.
func (s *strays) follow(interval time.Duration, done <-chan struct{}) {
	t := time.NewTicker(interval)
	defer t.Stop()
	for {
		s.look()
		select {
		case <-done:
			return
		case <-t.C:
		}
	}
}

type procRow struct{ pid, ppid, pgid int }

func listProcs() []procRow {
	out, err := exec.Command("ps", "-A", "-o", "pid=,ppid=,pgid=").Output()
	if err != nil {
		return nil
	}
	var rows []procRow
	for _, line := range strings.Split(string(out), "\n") {
		f := strings.Fields(line)
		if len(f) != 3 {
			continue
		}
		pid, e1 := strconv.Atoi(f[0])
		ppid, e2 := strconv.Atoi(f[1])
		pgid, e3 := strconv.Atoi(f[2])
		if e1 == nil && e2 == nil && e3 == nil {
			rows = append(rows, procRow{pid, ppid, pgid})
		}
	}
	return rows
}

// look remembers every process below the run now.
func (s *strays) look() {
	rows := listProcs()
	if rows == nil {
		return
	}
	children := map[int][]int{}
	roots := map[int]bool{s.leader: true}
	for _, r := range rows {
		children[r.ppid] = append(children[r.ppid], r.pid)
		if s.pgid > 1 && r.pgid == s.pgid {
			roots[r.pid] = true
		}
	}
	s.mu.Lock()
	for p := range s.seen {
		roots[p] = true
	}
	s.mu.Unlock()
	self := os.Getpid()
	found := map[int]bool{}
	queue := make([]int, 0, len(roots))
	for p := range roots {
		queue = append(queue, p)
	}
	for len(queue) > 0 && len(found) < 10000 {
		p := queue[0]
		queue = queue[1:]
		for _, c := range children[p] {
			if c > 1 && c != self && !found[c] {
				found[c] = true
				queue = append(queue, c)
			}
		}
	}
	for p := range found {
		s.mu.Lock()
		_, known := s.seen[p]
		s.mu.Unlock()
		if known {
			continue
		}
		start, err := processStart(p)
		if err != nil {
			continue
		}
		s.mu.Lock()
		s.seen[p] = start
		s.mu.Unlock()
	}
}

// end kills every remembered process still running as the one that was seen, and reports the
// ids it had to kill.
func (s *strays) end() []int {
	s.look()
	s.mu.Lock()
	seen := make(map[int]string, len(s.seen))
	for p, st := range s.seen {
		seen[p] = st
	}
	s.mu.Unlock()
	var killed []int
	for p, st := range seen {
		if now, err := processStart(p); err == nil && now == st {
			if syscall.Kill(p, syscall.SIGKILL) == nil {
				killed = append(killed, p)
			}
		}
	}
	for deadline := time.Now().Add(time.Second); time.Now().Before(deadline); time.Sleep(20 * time.Millisecond) {
		left := false
		for _, p := range killed {
			if _, err := processStart(p); err == nil {
				left = true
				break
			}
		}
		if !left {
			break
		}
	}
	return killed
}
