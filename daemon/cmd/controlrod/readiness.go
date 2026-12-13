package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"

	"github.com/flyfission/control-rod/daemon/internal/runner"
)

// readinessCheck runs `controlrod readiness [--dir DIR] [--forget]`: the host checks a card in that
// repository meets on this computer (checkout rule, setup programs, test command and fence, the kept
// base test result), so `controlrod doctor` says before a card whether it is expected to finish. It
// changes nothing, except that --forget first drops the base test results the daemon keeps, so the
// next card on each base runs them again. Exit 0 with the rows, 3 when the folder is not in a Git
// repository, 2 on bad flags, 1 when --forget cannot write the kept results.
func readinessCheck(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("readiness", flag.ContinueOnError)
	fs.SetOutput(stderr)
	dir := fs.String("dir", ".", "a folder in the repository to check")
	forget := fs.Bool("forget", false, "drop the kept base test results first, so the next card runs them again")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	abs, err := filepath.Abs(*dir)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 2
	}
	home, herr := os.UserHomeDir()
	daemonHome, derr := runner.Home(os.Getenv)
	if herr != nil || derr != nil {
		fmt.Fprintln(stdout, "--    cards: the home folder cannot be resolved, so the checks cannot run; set HOME")
		return 0
	}
	if *forget {
		n, ferr := runner.ForgetBaselines(daemonHome)
		if ferr != nil {
			fmt.Fprintf(stderr, "could not drop the kept base test results: %v\n", ferr)
			return 1
		}
		fmt.Fprintf(stdout, "ok    base tests: dropped %d kept result(s); the next card on each base runs them again\n", n)
	}
	at := runner.SandboxPaths{Home: home, DaemonHome: daemonHome, Workspace: abs, Logins: runner.LoginLocations(os.Getenv, home), LoginCopies: runner.LoginCopyLocations()}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	r, err := runner.CheckReadiness(ctx, abs, daemonHome, runner.DefaultAuthorSandboxPolicy(), at)
	if runner.IsNotRepository(err) {
		return 3
	}
	if err != nil {
		fmt.Fprintf(stdout, "--    cards: %v\n", err)
		return 0
	}
	for _, c := range r.Checks {
		mark := "ok  "
		if !c.OK {
			mark = "--  "
		}
		fmt.Fprintf(stdout, "%s  %s: %s\n", mark, c.Name, c.Text)
	}
	if r.ExpectedToFinish {
		fmt.Fprintln(stdout, "ok    cards here: expected to finish on this computer (the agent's own work aside)")
	} else {
		fmt.Fprintf(stdout, "--    cards here: not expected to finish until the %d row(s) above are fixed\n", len(r.Reasons()))
	}
	return 0
}
