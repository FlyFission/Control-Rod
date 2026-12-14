package runner

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Card readiness (change record baseline-first-gate): the host checks a card meets on this computer
// that do not depend on the agent, run once for a repository instead of once per card after an
// author run is paid for. It changes nothing; the base tests themselves run only with a card, so
// this reads their kept result.

// ReadinessCheck is one host check, in plain words.
type ReadinessCheck struct {
	Name string
	OK   bool
	Text string
}

// Readiness is whether a card in a repository is expected to finish on this computer, and why not.
type Readiness struct {
	ExpectedToFinish bool
	Checks           []ReadinessCheck
}

// Reasons are the texts of the checks that did not pass.
func (r Readiness) Reasons() []string {
	var out []string
	for _, c := range r.Checks {
		if !c.OK {
			out = append(out, c.Name+": "+c.Text)
		}
	}
	return out
}

// errNotRepository is CheckReadiness's error for a folder that is not in a Git repository.
var errNotRepository = errors.New("not a Git repository")

// IsNotRepository reports whether err says the folder is not in a Git repository.
func IsNotRepository(err error) bool { return errors.Is(err, errNotRepository) }

// CheckReadiness runs the deterministic host checks for cards in the repository holding dir: the
// daemon's checkout rule for a checkout beside it, the setup step's programs, the test command, its
// program and fence, and the kept base test result for the current commit. p is the sandbox policy
// the checks hold the repository to; daemonHome is where the base results are kept.
func CheckReadiness(ctx context.Context, dir, daemonHome string, p *SandboxPolicy, at SandboxPaths) (Readiness, error) {
	top, err := checkoutGit(dir, "rev-parse", "--show-toplevel")
	if err != nil || top == "" {
		return Readiness{}, errNotRepository
	}
	head, herr := checkoutGit(top, "rev-parse", "--verify", "HEAD^{commit}")
	gitDir, _ := checkoutGit(top, "rev-parse", "--absolute-git-dir")
	common, _ := checkoutGit(top, "rev-parse", "--path-format=absolute", "--git-common-dir")
	var r Readiness
	add := func(name string, ok bool, format string, args ...any) {
		r.Checks = append(r.Checks, ReadinessCheck{Name: name, OK: ok, Text: fmt.Sprintf(format, args...)})
	}

	// A card's checkout is a worktree beside this one, under the same folder.
	b := &CheckoutBinding{Repo: top, Root: filepath.Dir(top), Path: top, GitDir: gitDir, CommonDir: common}
	if cerr := validateCheckoutHost(b, at, p); cerr != nil {
		add("checkout", false, "a card's checkout here would be refused (%v).", cerr)
	} else {
		add("checkout", true, "a card's checkout in %s passes the daemon's checkout rule.", filepath.Dir(top))
	}

	pathList := setupPath(os.Getenv("PATH"), top)
	if steps := SetupSteps(top); len(steps) == 0 {
		add("setup", true, "nothing to install before a card.")
	} else {
		var missing, have []string
		for _, s := range steps {
			if resolveTool(top, s.Bin, pathList) == "" {
				missing = append(missing, fmt.Sprintf("%s (for %s)", s.Bin, s.Lockfile))
			} else {
				have = append(have, s.command())
			}
		}
		if len(missing) > 0 {
			add("setup", false, "not installed on this computer: %s, so a card's packages cannot be installed and its tests cannot run.", strings.Join(missing, ", "))
		} else {
			add("setup", true, "%s.", strings.Join(have, "; "))
		}
	}

	tc, ok := TestCommandFor(top)
	if !ok {
		add("tests", true, "this project names no test command, so cards are judged on their check alone.")
		r.ExpectedToFinish = len(r.Reasons()) == 0
		return r, nil
	}
	cmd := strings.Join(tc.argv(), " ")
	bin := resolveTool(top, tc.Bin, pathList)
	switch {
	case bin == "":
		add("tests", false, "%s (from %s) needs %s, which is not installed on this computer.", cmd, tc.ChosenBy, tc.Bin)
	default:
		fence, ferr := newTestFence(top, p, at)
		switch {
		case ferr != nil:
			add("tests", false, "the sandbox for %s could not be set up (%v).", cmd, ferr)
		case fence.Hides(bin):
			add("tests", false, "%s is installed in %s, a folder the sandbox hides, so %s cannot run there.", tc.Bin, filepath.Dir(bin), cmd)
		default:
			pctx, cancel := context.WithTimeout(ctx, 30*time.Second)
			perr := probeFence(pctx, fence, top)
			cancel()
			if perr != nil {
				add("tests", false, "the sandbox for %s refused to start (%v).", cmd, perr)
			} else {
				add("tests", true, "%s (from %s) can start in the sandbox.", cmd, tc.ChosenBy)
			}
		}
		if fence != nil {
			fence.Close()
		}
	}

	tree, terr := checkoutGit(top, "rev-parse", "--verify", "HEAD^{tree}")
	switch {
	case herr != nil || terr != nil:
		add("base tests", false, "the current commit could not be read (%v).", errors.Join(herr, terr))
	default:
		// By tree and command, newest first: the daemon's own key also names its PATH and locale,
		// which this shell need not share.
		rec, ok := newBaselineStore(daemonHome).newest(tree, tc.argv(), time.Now())
		switch {
		case !ok:
			add("base tests", true, "no result kept for commit %s on this computer yet; the first card runs them before its author starts.", shortCommit(head))
		case rec.Tests.Outcome == TestsPassed:
			add("base tests", true, "passed on commit %s (%s).", shortCommit(head), rec.At.UTC().Format(time.RFC3339))
		default:
			add("base tests", false, "on commit %s, in this computer's sandbox (%s): %s Other cards on this commit stop before their author until it passes; the result is checked again after %s, on a rerun of the same card, or now with `controlrod readiness --forget`.", shortCommit(head), rec.At.UTC().Format(time.RFC3339), rec.Tests.Summary(), baselineFailTTL)
		}
	}
	r.ExpectedToFinish = len(r.Reasons()) == 0
	return r, nil
}

// DefaultAuthorSandboxPolicy is the author's policy for a project with no network hosts, as
// services/api/src/sandbox.ts content(org, []) builds it: the fence the base tests and the tests
// after the author run in. Readiness holds a repository to it.
func DefaultAuthorSandboxPolicy() *SandboxPolicy {
	p := DefaultCheckerSandboxPolicy()
	p.ID = "sbp_none-author"
	return p
}
