//go:build unix

package runner

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// baseLab is a daemon running the fake runtime with both test hooks set: base returns the base
// tests' result and counts its calls; after is the result after the author.
type baseLab struct {
	d         *Daemon
	baseCalls int
	afterRan  bool
	seen      string // project.txt as the base tests saw it
}

func newBaseLab(t *testing.T, base, after TestRun, write bool) *baseLab {
	t.Helper()
	l := &baseLab{d: New(Config{API: egressOnlyAPI(t), Home: t.TempDir(), Runtimes: []string{"fake"}, Timeout: time.Hour, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})}
	l.d.setup = func(context.Context, string, SetupStep) ([]byte, error) { return nil, nil }
	l.d.baseTests = func(_ context.Context, ws *Workspace, _ *SandboxPolicy, limit time.Duration) TestRun {
		l.baseCalls++
		b, _ := os.ReadFile(filepath.Join(ws.Dir, "project.txt"))
		l.seen = string(b)
		if limit <= 0 || limit > TestTimeout {
			t.Errorf("base limit %s", limit)
		}
		if write {
			// Tests that leave files behind: the author must still start on the commit.
			_ = os.WriteFile(filepath.Join(ws.Dir, "coverage.out"), []byte("x"), 0o600)
			_ = os.WriteFile(filepath.Join(ws.Dir, "project.txt"), []byte("snapshot\n"), 0o600)
		}
		return base
	}
	l.d.tests = func(_ context.Context, ws *Workspace, _ *SandboxPolicy, _ time.Duration) TestRun {
		l.afterRan = true
		return after
	}
	return l
}

func intp(i int) *int { return &i }

func TestBaselineFirstGate(t *testing.T) {
	passed := TestRun{Outcome: TestsPassed, Command: []string{"go", "test", "./..."}, ExitCode: intp(0)}
	failed := TestRun{Outcome: TestsFailed, Command: []string{"go", "test", "./..."}, ExitCode: intp(1)}
	unrunnable := TestRun{Outcome: TestsNotRun, Command: []string{"go", "test", "./..."}, Reason: "go is not installed on this computer.", environmental: true}
	timedOut := TestRun{Outcome: TestsNotRun, Command: []string{"go", "test", "./..."}, Reason: "go test ./... took longer than 15 min 0 s and was stopped."}
	refused := TestRun{Outcome: TestsNotRun, Command: []string{"go", "test", "./..."}, Reason: "the sandbox refused to start (exit status 1)."}
	cases := []struct {
		name        string
		base, after TestRun
		wantStatus  string
		wantKind    string
		wantErr     string
		wantAuthor  bool
		wantLine    string
		wantBase    string // "" when the tests after the author carry no base result
		wantKept    bool
	}{
		{name: "passing base, passing change", base: passed, after: passed, wantStatus: "succeeded", wantAuthor: true, wantLine: "Tests passed", wantBase: TestsPassed, wantKept: true},
		{name: "failure on a passing base", base: passed, after: failed, wantStatus: "succeeded", wantAuthor: true, wantLine: "They passed on the unchanged base commit", wantBase: TestsPassed, wantKept: true},
		{name: "failing base stops before the author", base: failed, wantStatus: "failed", wantKind: "env-baseline", wantErr: "already fail on the unchanged base commit", wantKept: true},
		{name: "unrunnable base stops before the author, kept nowhere", base: unrunnable, wantStatus: "failed", wantKind: "env-baseline", wantErr: "cannot run on the unchanged base commit"},
		{name: "timeout is no base result", base: timedOut, after: passed, wantStatus: "succeeded", wantAuthor: true, wantLine: "no base result"},
		{name: "a refused sandbox is no base result", base: refused, after: passed, wantStatus: "succeeded", wantAuthor: true, wantLine: "no base result"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			b := checkoutFixtureWith(t, map[string]string{"go.mod": "module x\n"})
			l := newBaseLab(t, c.base, c.after, false)
			comp, err := l.d.execute(context.Background(), authorCheckoutJob(t, "base-gate", b, checkoutEditScript))
			if err != nil {
				t.Fatal(err)
			}
			if comp.Status != c.wantStatus || comp.FailureKind != c.wantKind || !strings.Contains(comp.Error, c.wantErr) {
				t.Fatalf("status %q kind %q error %q", comp.Status, comp.FailureKind, comp.Error)
			}
			if l.baseCalls != 1 || l.seen != "before\n" {
				t.Fatalf("base tests ran %d times on %q", l.baseCalls, l.seen)
			}
			if kept := len(l.d.baselines.read()) == 1; kept != c.wantKept {
				t.Fatalf("kept %v, want %v: %+v", kept, c.wantKept, l.d.baselines.read())
			}
			got, _ := os.ReadFile(filepath.Join(b.Path, "project.txt"))
			if authored := string(got) == "after\n"; authored != c.wantAuthor || l.afterRan != c.wantAuthor {
				t.Fatalf("author ran %v (project.txt %q), tests after %v; want %v", authored, got, l.afterRan, c.wantAuthor)
			}
			if !c.wantAuthor {
				if comp.Containment != "none" || comp.Tests != nil {
					t.Fatalf("a stop before the author must say nothing started: %q %+v", comp.Containment, comp.Tests)
				}
				if !strings.Contains(comp.Error, b.Head[:12]) {
					t.Fatalf("the stop does not name the base: %q", comp.Error)
				}
				return
			}
			if comp.Tests == nil {
				t.Fatal("no tests after the author")
			}
			if c.wantBase == "" {
				if comp.Tests.Baseline != nil {
					t.Fatalf("no base result was had, yet the tests carry one: %+v", comp.Tests.Baseline)
				}
			} else if comp.Tests.Baseline == nil || comp.Tests.Baseline.Outcome != c.wantBase || comp.Tests.Baseline.Commit != b.Head || comp.Tests.Baseline.Cached {
				t.Fatalf("tests %+v", comp.Tests)
			}
			if !slices.ContainsFunc(comp.Events, func(e Event) bool { return strings.Contains(e.Text, c.wantLine) }) {
				t.Fatalf("no %q line: %+v", c.wantLine, comp.Events)
			}
			if slices.ContainsFunc(comp.Events, func(e Event) bool { return strings.Contains(e.Text, "made them fail") }) {
				t.Fatal("the log claims the change made the tests fail")
			}
		})
	}
}

// Files the base tests wrote or changed are undone before the author starts: the author sees the
// committed project.txt, and its change holds neither the changed nor the new file.
func TestBaselineRestoresTheCheckout(t *testing.T) {
	b := checkoutFixtureWith(t, map[string]string{"go.mod": "module x\n"})
	passed := TestRun{Outcome: TestsPassed, Command: []string{"go", "test", "./..."}, ExitCode: intp(0)}
	l := newBaseLab(t, passed, passed, true)
	// The author records project.txt as it found it, and changes nothing else.
	script := "#!/bin/sh\nset -eu\ncp project.txt seen.txt\n"
	comp, err := l.d.execute(context.Background(), authorCheckoutJob(t, "restore", b, script))
	if err != nil || comp.Status != "succeeded" {
		t.Fatalf("%v %q %q", err, comp.Status, comp.Error)
	}
	if seen, _ := os.ReadFile(filepath.Join(b.Path, "seen.txt")); string(seen) != "before\n" {
		t.Fatalf("the author started on project.txt %q", seen)
	}
	patch, err := worktreePatch(context.Background(), b, 0)
	if err != nil {
		t.Fatal(err)
	}
	p := string(patch)
	if !strings.Contains(p, "seen.txt") || strings.Contains(p, "project.txt") || strings.Contains(p, "coverage.out") || strings.Contains(p, "snapshot") {
		t.Fatalf("the author's change holds what the base tests wrote:\n%s", p)
	}
}

// The base gets at most half of the run's remaining time.
func TestBaselineBudget(t *testing.T) {
	b := checkoutFixtureWith(t, map[string]string{"go.mod": "module x\n"})
	passed := TestRun{Outcome: TestsPassed, Command: []string{"go", "test", "./..."}, ExitCode: intp(0)}
	l := newBaseLab(t, passed, passed, false)
	l.d.cfg.Timeout = 10 * time.Minute
	var got time.Duration
	l.d.baseTests = func(_ context.Context, _ *Workspace, _ *SandboxPolicy, limit time.Duration) TestRun {
		got = limit
		return passed
	}
	if _, err := l.d.execute(context.Background(), authorCheckoutJob(t, "budget", b, checkoutEditScript)); err != nil {
		t.Fatal(err)
	}
	if got > 5*time.Minute || got < 4*time.Minute {
		t.Fatalf("base limit %s for a 10 min run", got)
	}
}

// A run stopped during the base tests keeps nothing; a card waiting on another's base run for the
// same key stops waiting when its own run stops.
func TestBaselineStopKeepsNothing(t *testing.T) {
	b := checkoutFixtureWith(t, map[string]string{"go.mod": "module x\n"})
	ws := &Workspace{Dir: b.Path, Checkout: b}
	passed := TestRun{Outcome: TestsPassed, Command: []string{"go", "test", "./..."}, ExitCode: intp(0)}
	l := newBaseLab(t, passed, passed, false)
	ctx, cancel := context.WithCancel(context.Background())
	l.d.baseTests = func(context.Context, *Workspace, *SandboxPolicy, time.Duration) TestRun {
		cancel()
		return TestRun{Outcome: TestsNotRun, Command: passed.Command, Reason: "the run was stopped before the tests finished."}
	}
	out := l.d.testBase(ctx, ws, nil, time.Now().Add(time.Hour), "WP-1", false)
	if out.stop != "" || out.rec != nil || len(l.d.baselines.read()) != 0 {
		t.Fatalf("a stopped base run: %+v, kept %+v", out, l.d.baselines.read())
	}

	// Another card holds the key: this one waits until its own context ends.
	tc, _ := TestCommandFor(b.Path)
	key, _, err := baselineKey(b.Path, b.Head, tc)
	if err != nil {
		t.Fatal(err)
	}
	release, err := l.d.baselines.hold(context.Background(), key)
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	wctx, wcancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer wcancel()
	calls := l.baseCalls
	done := make(chan baseOutcome, 1)
	go func() { done <- l.d.testBase(wctx, ws, nil, time.Now().Add(time.Hour), "WP-2", false) }()
	select {
	case out := <-done:
		if out.stop != "" || out.rec != nil || len(out.notes) != 1 || !strings.Contains(out.notes[0], "stopped while another card") || l.baseCalls != calls {
			t.Fatalf("a cancelled wait: %+v", out)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("a card waiting for the base kept waiting after its run stopped")
	}
}

// A base result is not kept when this run's setup did not install everything.
func TestBaselineNotKeptAfterFailedSetup(t *testing.T) {
	b := checkoutFixtureWith(t, map[string]string{"go.mod": "module x\n"})
	ws := &Workspace{Dir: b.Path, Checkout: b}
	failed := TestRun{Outcome: TestsFailed, Command: []string{"go", "test", "./..."}, ExitCode: intp(1)}
	l := newBaseLab(t, failed, failed, false)
	out := l.d.testBase(context.Background(), ws, nil, time.Now().Add(time.Hour), "WP-1", true)
	if out.stop == "" || len(l.d.baselines.read()) != 0 {
		t.Fatalf("after a failed setup: %+v, kept %+v", out, l.d.baselines.read())
	}
	if !setupDegraded([]Event{{Text: "Setup: \"pnpm install\" failed (exit 1)."}}) || setupDegraded([]Event{{Text: setupInstalledNote + "pnpm-lock.yaml with \"pnpm install\" in 3s."}}) {
		t.Fatal("setupDegraded misreads the setup notes")
	}
}

// The next card on the same base and environment reads the kept result: a red base stops another
// card without running the tests or the author again; a green one lets it start, also on a later
// round whose checkout already holds changes. A rerun of the card that kept a red result tests the
// base again.
func TestBaselineCacheHit(t *testing.T) {
	red := TestRun{Outcome: TestsFailed, Command: []string{"go", "test", "./..."}, ExitCode: intp(1)}
	green := TestRun{Outcome: TestsPassed, Command: []string{"go", "test", "./..."}, ExitCode: intp(0)}
	for _, c := range []struct {
		name        string
		base        TestRun
		samePackage bool
		wantStatus  string
		wantCalls   int
	}{
		{"red base, another card", red, false, "failed", 1},
		{"red base, rerun of the same card", red, true, "failed", 2},
		{"green base", green, true, "succeeded", 1},
	} {
		t.Run(c.name, func(t *testing.T) {
			b := checkoutFixtureWith(t, map[string]string{"go.mod": "module x\n"})
			l := newBaseLab(t, c.base, green, false)
			first, err := l.d.execute(context.Background(), authorCheckoutJob(t, "first", b, checkoutEditScript))
			if err != nil {
				t.Fatal(err)
			}
			job := authorCheckoutJob(t, "second", b, checkoutEditScript)
			if !c.samePackage {
				job.Run.PackageID = "WP-0008"
			}
			second, err := l.d.execute(context.Background(), job)
			if err != nil {
				t.Fatal(err)
			}
			if l.baseCalls != c.wantCalls {
				t.Fatalf("the base tests ran %d times, want %d", l.baseCalls, c.wantCalls)
			}
			if first.Status != c.wantStatus || second.Status != c.wantStatus {
				t.Fatalf("first %q, second %q (%s)", first.Status, second.Status, second.Error)
			}
			if c.wantStatus == "failed" {
				if c.samePackage {
					if second.FailureKind != "env-baseline" || strings.Contains(second.Error, "was kept from") {
						t.Fatalf("rerun: %q %q", second.FailureKind, second.Error)
					}
					return
				}
				if second.FailureKind != "env-baseline" || !strings.Contains(second.Error, "was kept from") || !strings.Contains(second.Error, "controlrod readiness --forget") {
					t.Fatalf("second: %q %q", second.FailureKind, second.Error)
				}
				return
			}
			if second.Tests == nil || second.Tests.Baseline == nil || !second.Tests.Baseline.Cached || second.Tests.Baseline.Commit != b.Head {
				t.Fatalf("second tests %+v", second.Tests)
			}
		})
	}
}

// A kept red base is checked again after baselineFailTTL; a green one is kept longer. The store
// keeps at most baselineMaxEntries.
func TestBaselineStoreFreshness(t *testing.T) {
	s := newBaselineStore(t.TempDir())
	now := time.Now().UTC()
	if err := s.put("red", baselineRecord{Commit: "c", Tests: TestRun{Outcome: TestsFailed}, At: now}, now); err != nil {
		t.Fatal(err)
	}
	if err := s.put("green", baselineRecord{Commit: "c", Tests: TestRun{Outcome: TestsPassed}, At: now}, now); err != nil {
		t.Fatal(err)
	}
	later := now.Add(baselineFailTTL + time.Minute)
	if _, ok := s.get("red", later); ok {
		t.Fatal("a red base was reused past its time")
	}
	if _, ok := s.get("green", later); !ok {
		t.Fatal("a green base was dropped early")
	}
	if _, ok := s.get("green", now.Add(baselinePassTTL+time.Minute)); ok {
		t.Fatal("a green base was kept past its time")
	}
	for i := range baselineMaxEntries + 5 {
		at := now.Add(time.Duration(i) * time.Second)
		if err := s.put(strings.Repeat("k", 1+i%3)+time.Duration(i).String(), baselineRecord{Tests: TestRun{Outcome: TestsPassed}, At: at}, at); err != nil {
			t.Fatal(err)
		}
	}
	if n := len(s.read()); n != baselineMaxEntries {
		t.Fatalf("kept %d results", n)
	}
}

// Two writers on one file (two daemons, or readiness --forget beside a daemon) keep each other's
// entries: the file lock serializes their read-modify-write.
func TestBaselineStoreTwoWriters(t *testing.T) {
	home := t.TempDir()
	a, b := newBaselineStore(home), newBaselineStore(home)
	now := time.Now().UTC()
	var wg sync.WaitGroup
	for i := range 40 {
		s := a
		if i%2 == 1 {
			s = b
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := s.put(fmt.Sprint("k", i), baselineRecord{Tests: TestRun{Outcome: TestsPassed}, At: now}, now); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	if n := len(a.read()); n != 40 {
		t.Fatalf("kept %d of 40 results", n)
	}
}

// What the run log says about the tests after the author, against the base. It never claims the
// change made them fail: a flaky test, or a result kept on another commit, can fail either way.
func TestTestsLineAgainstTheBase(t *testing.T) {
	failed := TestRun{Outcome: TestsFailed, Command: []string{"pnpm", "test"}, ExitCode: intp(1)}
	commit := strings.Repeat("a", 40)
	kept := time.Date(2026, 12, 13, 10, 0, 0, 0, time.UTC)
	cases := []struct {
		name   string
		after  TestRun
		base   *baselineRecord
		keptAt time.Time
		want   string
		not    string
	}{
		{"failure on a passing base", failed, &baselineRecord{Commit: commit, Tests: TestRun{Outcome: TestsPassed}}, time.Time{}, "They passed on the unchanged base commit aaaaaaaaaaaa, before the author started.", "made them fail"},
		{"failure on a kept passing base", failed, &baselineRecord{Commit: commit, Tests: TestRun{Outcome: TestsPassed}}, kept, "in a result kept from 2026-12-13T10:00:00Z", "made them fail"},
		{"no base result", failed, nil, time.Time{}, "Tests failed", "base"},
		{"passing after", TestRun{Outcome: TestsPassed, Command: []string{"pnpm", "test"}}, &baselineRecord{Commit: commit, Tests: TestRun{Outcome: TestsPassed}}, time.Time{}, "Tests passed", "base"},
	}
	for _, c := range cases {
		tr := withBaseline(c.after, c.base, false)
		got := testsLine(tr, c.keptAt)
		if !strings.Contains(got, c.want) || strings.Contains(got, c.not) {
			t.Errorf("%s: %q", c.name, got)
		}
		if c.base != nil && (tr.Baseline == nil || tr.Baseline.Commit != commit) {
			t.Errorf("%s: baseline %+v", c.name, tr.Baseline)
		}
	}
	if baselineStops(TestRun{Outcome: TestsPassed}, commit, nil) != "" {
		t.Error("a green base stopped the author")
	}
	// Only a real failure (an exit status) or a toolchain this computer lacks stops the author.
	for _, tr := range []TestRun{
		{Outcome: TestsFailed},
		{Outcome: TestsNotRun, Reason: "go test ./... took longer than 15 min 0 s and was stopped."},
		{Outcome: TestsNotRun, Reason: "the sandbox could not be set up (x)."},
	} {
		if s := baselineStops(tr, commit, nil); s != "" {
			t.Errorf("%+v stopped the author: %q", tr, s)
		}
	}
}

// A base error places the run as env-baseline.
func TestFailKindBaseline(t *testing.T) {
	if got := failKind(errBaseline{why: "red"}); got != "env-baseline" {
		t.Fatalf("got %q", got)
	}
}

// Readiness reads the repository's checks and the kept base result once, without a card.
func TestCheckReadiness(t *testing.T) {
	b := checkoutFixtureWith(t, map[string]string{"go.mod": "module x\n"})
	home := t.TempDir()
	at := SandboxPaths{Home: os.Getenv("HOME"), DaemonHome: home, Workspace: b.Path}
	r, err := CheckReadiness(context.Background(), b.Path, home, testPolicy(), at)
	if err != nil {
		t.Fatal(err)
	}
	names := []string{}
	for _, c := range r.Checks {
		names = append(names, c.Name)
	}
	if !slices.Equal(names, []string{"checkout", "setup", "tests", "base tests"}) {
		t.Fatalf("checks %v", names)
	}
	if c := r.Checks[0]; !c.OK {
		t.Fatalf("checkout: %+v", c)
	}
	// A red base kept for this commit makes the repository not expected to finish, and says why.
	// It is found by tree and command, whatever key (PATH, locale) the daemon kept it under.
	tc, _ := TestCommandFor(b.Path)
	_, tree, err := baselineKey(b.Path, b.Head, tc)
	if err != nil {
		t.Fatal(err)
	}
	red := TestRun{Outcome: TestsFailed, Command: tc.argv(), ExitCode: intp(1), Reason: ""}
	if err := newBaselineStore(home).put("another-environment", baselineRecord{Commit: b.Head, Tree: tree, Tests: red, At: time.Now()}, time.Now()); err != nil {
		t.Fatal(err)
	}
	r, err = CheckReadiness(context.Background(), b.Path, home, testPolicy(), at)
	if err != nil {
		t.Fatal(err)
	}
	if r.ExpectedToFinish || !slices.ContainsFunc(r.Reasons(), func(s string) bool {
		return strings.HasPrefix(s, "base tests:") && strings.Contains(s, "Tests failed") && strings.Contains(s, "controlrod readiness --forget")
	}) {
		t.Fatalf("readiness %+v", r)
	}
	// --forget drops it.
	if n, err := ForgetBaselines(home); err != nil || n != 1 {
		t.Fatalf("forget: %d %v", n, err)
	}
	if r, err = CheckReadiness(context.Background(), b.Path, home, testPolicy(), at); err != nil || !r.Checks[3].OK {
		t.Fatalf("after forget: %+v %v", r, err)
	}
	if _, err := CheckReadiness(context.Background(), t.TempDir(), home, testPolicy(), at); !IsNotRepository(err) {
		t.Fatalf("a plain folder: %v", err)
	}
}

// A repository that does not ignore node_modules is still at its base once setup has installed
// packages, at the top level or in a workspace package; restoring the base keeps them. A file the
// person left is still a change.
func TestCheckoutAtBaseLeavesInstalledPackagesOut(t *testing.T) {
	b := checkoutFixtureWith(t, map[string]string{"package.json": "{}\n"})
	for _, f := range []string{"node_modules/.pnpm-workspace-state-v1.json", "packages/a/node_modules/x/index.js", ".venv/bin/python"} {
		path := filepath.Join(b.Path, f)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("x\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if at, err := checkoutAtBase(b.Path); err != nil || !at {
		t.Fatalf("installed packages counted as a change: at=%v err=%v", at, err)
	}
	if err := os.WriteFile(filepath.Join(b.Path, "left.txt"), []byte("x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if at, _ := checkoutAtBase(b.Path); at {
		t.Fatal("a file the person left was not counted as a change")
	}
	if err := restoreBase(b); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(b.Path, "node_modules/.pnpm-workspace-state-v1.json")); err != nil {
		t.Fatalf("restoring the base removed installed packages: %v", err)
	}
	if _, err := os.Stat(filepath.Join(b.Path, "left.txt")); !os.IsNotExist(err) {
		t.Fatalf("restoring the base kept a new file: %v", err)
	}
}
