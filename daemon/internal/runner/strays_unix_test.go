//go:build unix

package runner

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

// #441: a run's child that starts its own session leaves the run's process group, so a run
// contained by process group alone left it running after the run ended (for days, on macOS).
func TestExecuteEndsAChildThatLeftTheProcessGroup(t *testing.T) {
	if _, err := exec.LookPath("perl"); err != nil {
		t.Skip("perl is needed to start a process in its own session")
	}
	dir := t.TempDir()
	// The child starts a new session (as Node's spawn with detached: true does), lets go of the
	// run's output, and writes its id; the leader then exits on its own.
	script := `perl -MPOSIX -e 'POSIX::setsid() or die; open(STDOUT, ">/dev/null"); open(STDERR, ">/dev/null"); open(my $f, ">", "stray.pid"); print $f $$; close $f; sleep 60' & ` +
		`for i in $(seq 1 100); do [ -s stray.pid ] && break; sleep 0.05; done; sleep 1; echo started`
	cmd := exec.Command("bash", "-c", script)
	cmd.Dir = dir
	k := Container{Mode: ContainGroup}
	unit := UnitName("testns", "run-stray", 1)
	k.Wrap(cmd, unit)
	// The sink is called from the output pumps and from the run's end at once, as in the daemon.
	var mu sync.Mutex
	var lines []string
	err := Execute(context.Background(), cmd, func(l string) { mu.Lock(); lines = append(lines, l); mu.Unlock() }, ExecHooks{Linger: 200 * time.Millisecond,
		Started: func(pid int) (*SpawnReceipt, error) {
			u, err := k.Locate(pid, unit)
			if err != nil {
				return nil, err
			}
			r, err := NewReceipt("run-stray", "tok", pid, 1, u)
			return &r, err
		}})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	b, rerr := os.ReadFile(filepath.Join(dir, "stray.pid"))
	if rerr != nil {
		t.Fatalf("the child did not start: %v", rerr)
	}
	stray, _ := strconv.Atoi(strings.TrimSpace(string(b)))
	if stray <= 1 {
		t.Fatalf("bad child id %q", b)
	}
	defer syscall.Kill(stray, syscall.SIGKILL)
	if _, err := processStart(stray); err == nil {
		t.Fatalf("the child that left the group still runs after its run ended; log: %v", lines)
	}
	if !strings.Contains(strings.Join(lines, "\n"), "outside its process group") {
		t.Fatalf("the run's log should say a process was ended; got %v", lines)
	}
}
