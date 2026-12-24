//go:build linux

package runner

import (
	"fmt"
	"os/exec"
	"testing"
)

// A fenced command lives in its own process namespace with a fresh /proc, so the processes
// outside it, and what /proc/<pid>/environ shows of them, are not there to read.
func TestFenceHidesOtherProcesses(t *testing.T) {
	for _, checker := range []bool{false, true} {
		t.Run(fmt.Sprintf("checker=%t", checker), func(t *testing.T) {
			lab := newFenceLab(t, checker)
			outside := exec.Command("sleep", "60")
			outside.Env = []string{"PROBE_MARKER=x"}
			if err := outside.Start(); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = outside.Process.Kill(); _ = outside.Wait() })
			for _, f := range []string{"environ", "cmdline"} {
				lab.expect(t, lab.command, false, "read", fmt.Sprintf("/proc/%d/%s", outside.Process.Pid, f))
			}
		})
	}
}
