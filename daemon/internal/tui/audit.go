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
		// No log at all is a machine with no runs yet; a head file without its log means
		// a record existed and is gone.
		if _, herr := os.Lstat(path + ".head"); herr == nil {
			out.Problem = "the flight record is missing, but its head file shows one existed"
			return out
		}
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
// into the Control Rod home. token is the room's sign-in: when it is not the saved CLI
// token the export cannot read the app's decisions, so it runs offline and says so.
func ExportAuditBundle(ctx context.Context, apiURL, token string, demo bool, now time.Time) AuditExport {
	out := AuditExport{Done: true}
	if demo {
		out.Err = "the demo has no record to export"
		return out
	}
	home, err := runner.Home(os.Getenv)
	if err != nil {
		out.Err = err.Error()
		return out
	}
	exe, err := os.Executable()
	if err != nil {
		out.Err = err.Error()
		return out
	}
	ont := findOntology(exe)
	if ont == "" {
		out.Err = "Control Rod's governance/ontology.json was not found: set CONTROLROD_ONTOLOGY to its path"
		return out
	}
	dir := filepath.Join(home, "audit-exports", now.UTC().Format("20060102-150405"))
	args := []string{"audit", "export", "--out", dir, "--ontology", ont}
	saved, _ := os.ReadFile(filepath.Join(home, "cli.token"))
	if t := strings.TrimSpace(token); t != "" && t != strings.TrimSpace(string(saved)) {
		args = append(args, "--offline")
		out.Note = "without the app's decisions (this room signed in with another token)"
	} else if apiURL != "" {
		args = append(args, "--api", apiURL)
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	b, err := exec.CommandContext(ctx, exe, args...).CombinedOutput()
	if err != nil {
		// The bundle can be written and still end with a failure: the command writes it,
		// then exits 1 when the flight record does not check out. Keep the folder and say
		// that, rather than echo the last line it printed (the digest).
		if _, serr := os.Stat(filepath.Join(dir, "audit-rollup.json")); serr == nil {
			out.Dir = dir
			out.Err = "the flight record does not check out (v shows why)"
			return out
		}
		lines := strings.Split(strings.TrimSpace(string(b)), "\n")
		out.Err = TruncatePlain(fallbackText(lines[len(lines)-1], err.Error()), 120)
		return out
	}
	out.Dir = dir
	return out
}

// findOntology finds Control Rod's governance/ontology.json: CONTROLROD_ONTOLOGY, then the
// working folder and its parents, then the folders above this program (links resolved).
func findOntology(exe string) string {
	if env := strings.TrimSpace(os.Getenv("CONTROLROD_ONTOLOGY")); env != "" {
		return env
	}
	var starts []string
	if wd, err := os.Getwd(); err == nil {
		starts = append(starts, wd)
	}
	if real, err := filepath.EvalSymlinks(exe); err == nil {
		exe = real
	}
	starts = append(starts, filepath.Dir(exe))
	for _, dir := range starts {
		for {
			c := filepath.Join(dir, "governance", "ontology.json")
			if fi, err := os.Stat(c); err == nil && !fi.IsDir() {
				return c
			}
			parent := filepath.Dir(dir)
			if parent == dir {
				break
			}
			dir = parent
		}
	}
	return ""
}
