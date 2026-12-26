//go:build unix

package main

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// An updater stopped at its timeout takes every process it started with it, so nothing keeps
// changing the install once claims resume.
func TestAStoppedUpdaterLeavesNoChildRunning(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancel()
	out, err := execUpdater(ctx, []string{"sh", "-c", "sleep 30 & echo $!; wait"})
	if err == nil {
		t.Fatal("a stopped updater reported success")
	}
	pid, perr := strconv.Atoi(strings.TrimSpace(out))
	if perr != nil {
		t.Fatalf("child pid not printed: %q", out)
	}
	if err := syscall.Kill(pid, 0); !errors.Is(err, syscall.ESRCH) {
		t.Fatalf("the updater's child %d still runs (%v)", pid, err)
	}
}
