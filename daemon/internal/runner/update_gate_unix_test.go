//go:build unix

package runner

import (
	"io"
	"log/slog"
	"os/exec"
	"testing"
)

// A run whose processes outlived it (its receipt kept because they would not stop) holds an agent
// update back until they are gone, even with every slot free.
func TestAnUpdateWaitsForRunProcessesLeftBehind(t *testing.T) {
	home := t.TempDir()
	d := &Daemon{receipts: NewReceipts(home), log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	if d.runProcessesLeft() {
		t.Fatal("no receipts, yet processes are said to be left")
	}
	cmd := exec.Command("sleep", "30")
	setProcessGroup(cmd)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	r, err := NewReceipt("run-left", "tok", cmd.Process.Pid, 1, Unit{Mode: ContainGroup})
	if err != nil {
		t.Fatal(err)
	}
	if err := d.receipts.Put(r); err != nil {
		t.Fatal(err)
	}
	if !d.runProcessesLeft() {
		t.Fatal("a live run process did not hold the update back")
	}
	_ = cmd.Process.Kill()
	_ = cmd.Wait()
	if d.runProcessesLeft() {
		t.Fatal("a run process gone still holds the update back")
	}
}
