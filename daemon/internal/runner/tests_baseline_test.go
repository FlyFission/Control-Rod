//go:build unix

package runner

import (
	"context"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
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
	l := &baseLab{d: New(Config{Home: t.TempDir(), Runtimes: []string{"fake"}, Timeout: time.Hour, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})}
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
	unrunnable := TestRun{Outcome: TestsNotRun, Command: []string{"go", "test", "./..."}, Reason: "go is not installed on this computer."}
	cases := []struct {
		name        string
		base, after TestRun
		write       bool
		wantStatus  string
		wantKind    string
		wantErr     string
		wantAuthor  bool
		wantLine    string
		wantBase    string
	}{
		{name: "passing base, passing change", base: passed, after: passed, wantStatus: "succeeded", wantAuthor: true, wantLine: "Tests passed", wantBase: TestsPassed},
		{name: "change breaks a passing base", base: passed, after: failed, wantStatus: "succeeded", wantAuthor: true, wantLine: "so this change made them fail", wantBase: TestsPassed},
		{name: "failing base stops before the author", base: failed, wantStatus: "failed", wantKind: "env-baseline", wantErr: "already fail on the unchanged base commit"},
		{name: "unrunnable base stops before the author", base: unrunnable, wantStatus: "failed", wantKind: "env-baseline", wantErr: "cannot run on the unchanged base commit"},
		{name: "files the base tests wrote are undone", base: passed, after: passed, write: true, wantStatus: "succeeded", wantAuthor: true, wantLine: "Tests passed", wantBase: TestsPassed},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			b := checkoutFixtureWith(t, map[string]string{"go.mod": "module x\n"})
			l := newBaseLab(t, c.base, c.after, c.write)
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
			if comp.Tests == nil || comp.Tests.Baseline == nil || comp.Tests.Baseline.Outcome != c.wantBase || comp.Tests.Baseline.Commit != b.Head || comp.Tests.Baseline.Cached {
				t.Fatalf("tests %+v", comp.Tests)
			}
			if !slices.ContainsFunc(comp.Events, func(e Event) bool { return strings.Contains(e.Text, c.wantLine) }) {
				t.Fatalf("no %q line: %+v", c.wantLine, comp.Events)
			}
			if _, err := os.Stat(filepath.Join(b.Path, "coverage.out")); err == nil {
				t.Fatal("a file the base tests wrote is still in the checkout")
			}
		})
	}
}

// The next card on the same base and environment reads the kept result: a red base stops it without
// running the tests or the author again; a green one lets it start, also on a later round whose
// checkout already holds changes.
func TestBaselineCacheHit(t *testing.T) {
	for _, c := range []struct {
		name       string
		base       TestRun
		wantStatus string
	}{
		{"red base", TestRun{Outcome: TestsFailed, Command: []string{"go", "test", "./..."}, ExitCode: intp(1)}, "failed"},
		{"green base", TestRun{Outcome: TestsPassed, Command: []string{"go", "test", "./..."}, ExitCode: intp(0)}, "succeeded"},
	} {
		t.Run(c.name, func(t *testing.T) {
			b := checkoutFixtureWith(t, map[string]string{"go.mod": "module x\n"})
			l := newBaseLab(t, c.base, TestRun{Outcome: TestsPassed, Command: []string{"go", "test", "./..."}, ExitCode: intp(0)}, false)
			first, err := l.d.execute(context.Background(), authorCheckoutJob(t, "first", b, checkoutEditScript))
			if err != nil {
				t.Fatal(err)
			}
			second, err := l.d.execute(context.Background(), authorCheckoutJob(t, "second", b, checkoutEditScript))
			if err != nil {
				t.Fatal(err)
			}
			if l.baseCalls != 1 {
				t.Fatalf("the base tests ran %d times for one base", l.baseCalls)
			}
			if first.Status != c.wantStatus || second.Status != c.wantStatus {
				t.Fatalf("first %q, second %q (%s)", first.Status, second.Status, second.Error)
			}
			if c.wantStatus == "failed" {
				if second.FailureKind != "env-baseline" || !strings.Contains(second.Error, "kept from an earlier card") {
					t.Fatalf("second: %q %q", second.FailureKind, second.Error)
				}
				return
			}
			if second.Tests == nil || second.Tests.Baseline == nil || !second.Tests.Baseline.Cached {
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

// What the run log says about the tests after the author, against the base.
func TestTestsLineAgainstTheBase(t *testing.T) {
	failed := TestRun{Outcome: TestsFailed, Command: []string{"pnpm", "test"}, ExitCode: intp(1)}
	commit := strings.Repeat("a", 40)
	cases := []struct {
		name  string
		after TestRun
		base  *baselineRecord
		want  string
		not   string
	}{
		{"failures pre-existing on base", failed, &baselineRecord{Commit: commit, Tests: failed}, "was there before this change and is not the author's", "made them fail"},
		{"change breaks a passing base", failed, &baselineRecord{Commit: commit, Tests: TestRun{Outcome: TestsPassed}}, "so this change made them fail", "there before"},
		{"no base result", failed, nil, "Tests failed", "base"},
		{"passing after", TestRun{Outcome: TestsPassed, Command: []string{"pnpm", "test"}}, &baselineRecord{Commit: commit, Tests: failed}, "Tests passed", "base"},
	}
	for _, c := range cases {
		tr := withBaseline(c.after, c.base, false)
		got := testsLine(tr)
		if !strings.Contains(got, c.want) || strings.Contains(got, c.not) {
			t.Errorf("%s: %q", c.name, got)
		}
		if c.base != nil && (tr.Baseline == nil || tr.Baseline.Commit != commit) {
			t.Errorf("%s: baseline %+v", c.name, tr.Baseline)
		}
	}
	if baselineStops(TestRun{Outcome: TestsPassed}, commit, false) != "" {
		t.Error("a green base stopped the author")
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
	tc, _ := TestCommandFor(b.Path)
	key, err := baselineKey(b.Path, b.Head, tc)
	if err != nil {
		t.Fatal(err)
	}
	if err := newBaselineStore(home).put(key, baselineRecord{Commit: b.Head, Tests: TestRun{Outcome: TestsNotRun, Reason: "the sandbox refused to start."}, At: time.Now()}, time.Now()); err != nil {
		t.Fatal(err)
	}
	r, err = CheckReadiness(context.Background(), b.Path, home, testPolicy(), at)
	if err != nil {
		t.Fatal(err)
	}
	if r.ExpectedToFinish || !slices.ContainsFunc(r.Reasons(), func(s string) bool {
		return strings.HasPrefix(s, "base tests:") && strings.Contains(s, "sandbox refused")
	}) {
		t.Fatalf("readiness %+v", r)
	}
	if _, err := CheckReadiness(context.Background(), t.TempDir(), home, testPolicy(), at); !IsNotRepository(err) {
		t.Fatalf("a plain folder: %v", err)
	}
}
