package tui

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/flyfission/control-rod/daemon/internal/governance"
	"github.com/flyfission/control-rod/daemon/internal/runner"
)

// VerifyLocalRecord checks the daemon's flight record on this machine: every entry's hash
// chain, and whether the log reaches the head it recorded.
func VerifyLocalRecord(now time.Time) AuditCheck {
	out := AuditCheck{Done: true, At: now}
	home, err := runner.Home(os.Getenv)
	if err != nil {
		out.Problem = "the Control Rod home could not be found: " + err.Error()
		return out
	}
	path := runner.FlightLogPath(home)
	if _, err := os.Lstat(path); errors.Is(err, os.ErrNotExist) {
		out.NoLog = true
		return out
	}
	cv, err := governance.VerifyChain(path)
	if cv == nil {
		out.Problem = "could not read it"
		if err != nil {
			out.Problem += ": " + err.Error()
		}
		return out
	}
	out.Valid, out.Anchored, out.Events = cv.Valid, cv.Anchored, cv.EventCount
	if !cv.Valid {
		out.Problem = fallbackText(cv.FailureReason, "chain broken")
		if cv.FailedLine > 0 {
			out.Problem += " (line " + strconv.Itoa(cv.FailedLine) + ")"
		}
	}
	return out
}

// ExportAuditBundle writes an audit bundle with this same program (controlrod audit export)
// into the Control Rod home, and returns the folder.
func ExportAuditBundle(ctx context.Context, apiURL string, demo bool, now time.Time) (string, error) {
	if demo {
		return "", errors.New("the demo has no record to export")
	}
	home, err := runner.Home(os.Getenv)
	if err != nil {
		return "", err
	}
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(home, "audit-exports", now.UTC().Format("20060102-150405"))
	args := []string{"audit", "export", "--out", dir}
	if apiURL != "" {
		args = append(args, "--api", apiURL)
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, args...)
	b, err := cmd.CombinedOutput()
	if err != nil {
		lines := strings.Split(strings.TrimSpace(string(b)), "\n")
		return "", errors.New(TruncatePlain(fallbackText(lines[len(lines)-1], err.Error()), 120))
	}
	return dir, nil
}
