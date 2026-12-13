package runner

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

// The baseline-first test gate (change record baseline-first-gate). Before an author starts on a
// card, the daemon runs the project's test command on the unchanged base commit, in the same fence
// the tests run in after the author. A base that does not pass here says the computer (or the base
// itself) is red, not the change: the author is not started, and the card stops once with that
// reason. The result is kept per environment, so the next card on the same base and toolchain reads
// it instead of running the tests again or paying for an author run.

// baselineProfile names what a kept base result proves. Raise it when the fence or the gate's rules
// change, so results made under the old ones are not reused.
const baselineProfile = "1"

// How long a kept base result is reused. A red or not-run base is checked again sooner, because its
// cause is usually this computer's setup (a missing tool, a locale, shared memory), which the key
// below cannot see being fixed.
var (
	baselinePassTTL = 7 * 24 * time.Hour
	baselineFailTTL = 30 * time.Minute
)

const (
	baselineFileName   = "test-baselines.json"
	baselineMaxEntries = 256
)

// errBaseline ends an author run before its start because the base did not pass.
type errBaseline struct{ why string }

func (e errBaseline) Error() string { return e.why }

// TestBaseline is spec ControlRod.Records.TestBaseline.
type TestBaseline struct {
	Outcome string `json:"outcome"`
	Commit  string `json:"commit"`
	Cached  bool   `json:"cached"`
}

// baselineRecord is one kept base result.
type baselineRecord struct {
	Commit string    `json:"commit"`
	Tests  TestRun   `json:"tests"`
	At     time.Time `json:"at"`
}

func (r baselineRecord) fresh(now time.Time) bool {
	ttl := baselineFailTTL
	if r.Tests.Outcome == TestsPassed {
		ttl = baselinePassTTL
	}
	return !r.At.IsZero() && now.Sub(r.At) < ttl && !r.At.After(now.Add(time.Minute))
}

// baselineStore keeps base results in the daemon's home, one file, written whole.
type baselineStore struct {
	path string
	mu   sync.Mutex
	// keys holds one lock per environment key, so cards starting together on the same base run the
	// base tests once and the others wait for that result.
	keysMu sync.Mutex
	keys   map[string]*sync.Mutex
}

func newBaselineStore(home string) *baselineStore {
	return &baselineStore{path: filepath.Join(home, baselineFileName), keys: map[string]*sync.Mutex{}}
}

func (s *baselineStore) read() map[string]baselineRecord {
	m := map[string]baselineRecord{}
	b, err := os.ReadFile(s.path)
	if err != nil {
		return m
	}
	var f struct {
		Entries map[string]baselineRecord `json:"entries"`
	}
	if json.Unmarshal(b, &f) != nil || f.Entries == nil {
		return m
	}
	return f.Entries
}

// get returns the kept result for key while it is fresh.
func (s *baselineStore) get(key string, now time.Time) (baselineRecord, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.read()[key]
	if !ok || !r.fresh(now) {
		return baselineRecord{}, false
	}
	return r, true
}

// put keeps r under key, dropping stale results and the oldest beyond baselineMaxEntries.
func (s *baselineStore) put(key string, r baselineRecord, now time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	m := s.read()
	m[key] = r
	for k, v := range m {
		if !v.fresh(now) {
			delete(m, k)
		}
	}
	if len(m) > baselineMaxEntries {
		ks := make([]string, 0, len(m))
		for k := range m {
			ks = append(ks, k)
		}
		sort.Slice(ks, func(i, j int) bool { return m[ks[i]].At.Before(m[ks[j]].At) })
		for _, k := range ks[:len(m)-baselineMaxEntries] {
			delete(m, k)
		}
	}
	b, err := json.MarshalIndent(struct {
		Entries map[string]baselineRecord `json:"entries"`
	}{m}, "", " ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return err
	}
	return writeFileAtomic(s.path, b)
}

// hold takes key's lock; the returned func lets it go.
func (s *baselineStore) hold(key string) func() {
	s.keysMu.Lock()
	l, ok := s.keys[key]
	if !ok {
		l = &sync.Mutex{}
		s.keys[key] = l
	}
	s.keysMu.Unlock()
	l.Lock()
	return l.Unlock
}

// baselineKey names the environment a base result holds for: the base commit's tree (which covers
// the lockfiles and the files that choose the command), the command, the programs it and the usual
// runtimes resolve to on this computer (path, size and modification time: a new version is a new
// file, and nothing is run to ask), the locale the fence passes on, the OS and the gate's profile.
func baselineKey(dir, commit string, tc TestCommand) (string, error) {
	if commit == "" {
		return "", errors.New("the checkout has no bound commit")
	}
	tree, err := checkoutGitRaw(dir, "rev-parse", "--verify", commit+"^{tree}")
	if err != nil {
		return "", err
	}
	h := sha256.New()
	line := func(k, v string) { fmt.Fprintf(h, "%s=%q\n", k, v) }
	line("profile", baselineProfile)
	line("os", runtime.GOOS+"/"+runtime.GOARCH)
	line("tree", strings.TrimSpace(string(tree)))
	line("command", strings.Join(tc.argv(), "\x00"))
	line("chosen_by", tc.ChosenBy)
	pathList := setupPath(os.Getenv("PATH"), dir)
	line("tool", toolIdentity(resolveTool(dir, tc.Bin, pathList)))
	for _, name := range []string{"node", "go", "cargo", "python3", "uv", "bun", "pnpm", "npm", "bash"} {
		p, _ := lookIn(name, pathList)
		line("runtime:"+name, toolIdentity(p))
	}
	for _, k := range []string{"LANG", "LC_ALL", "LC_CTYPE"} {
		line("env:"+k, os.Getenv(k))
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func toolIdentity(p string) string {
	if p == "" {
		return "absent"
	}
	real, err := filepath.EvalSymlinks(p)
	if err != nil {
		real = p
	}
	fi, err := os.Stat(real)
	if err != nil {
		return real + " unreadable"
	}
	return fmt.Sprintf("%s %d %d", real, fi.Size(), fi.ModTime().UnixNano())
}

// runDirsExcluded are the pathspecs that leave this and other runs' reserved folders out of a
// checkout's status, as worktreePatch leaves them out of the patch.
var runDirsExcluded = []string{"--", ".", ":(exclude,glob).controlrod-run-*", ":(exclude,glob).controlrod-run-*/**"}

// checkoutAtBase reports whether the checkout holds exactly its commit: no changed tracked file and
// no new file git does not ignore (the run folders aside). An earlier round's work, or a file the
// person left, means the tests here would not be the base's.
func checkoutAtBase(dir string) (bool, error) {
	out, err := checkoutGitRaw(dir, append([]string{"status", "--porcelain=v1", "-z", "--untracked-files=normal"}, runDirsExcluded...)...)
	if err != nil {
		return false, err
	}
	return len(out) == 0, nil
}

// restoreBase puts a checkout that was at its base back there after the base tests: tracked files
// the tests changed are restored and files they created that git does not ignore are removed, so the
// author starts on the commit and the author's change holds nothing the base tests wrote. Ignored
// files (installed packages, caches) stay.
func restoreBase(dir string) error {
	if at, err := checkoutAtBase(dir); err != nil || at {
		return err
	}
	if _, err := checkoutGitRaw(dir, append([]string{"checkout"}, runDirsExcluded...)...); err != nil {
		return err
	}
	if _, err := checkoutGitRaw(dir, append([]string{"clean", "-f", "-d"}, runDirsExcluded...)...); err != nil {
		return err
	}
	if at, err := checkoutAtBase(dir); err != nil || !at {
		return errors.Join(err, errors.New("the checkout still differs from its commit"))
	}
	return nil
}

func shortCommit(c string) string {
	if len(c) > 12 {
		return c[:12]
	}
	return c
}

// baselineStops is why an author must not start on this base, in plain words, or "" when it may.
func baselineStops(base TestRun, commit string, cached bool) string {
	kept := ""
	if cached {
		kept = " This result was kept from an earlier card on the same base and environment, so the tests were not run again."
	}
	cmd := strings.Join(base.Command, " ")
	switch base.Outcome {
	case "", TestsPassed:
		return ""
	case TestsFailed:
		code := "an error"
		if base.ExitCode != nil {
			code = fmt.Sprintf("status %d", *base.ExitCode)
		}
		return clipReason(fmt.Sprintf("The project's tests already fail on the unchanged base commit %s in this computer's sandbox (%s exited with %s), so the author was not started and no agent run was spent. Fix the base, or this computer's setup, then run the card again.%s", shortCommit(commit), cmd, code, kept))
	default:
		return clipReason(fmt.Sprintf("The project's tests cannot run on the unchanged base commit %s in this computer's sandbox: %s The author was not started and no agent run was spent. Fix this computer's setup, then run the card again.%s", shortCommit(commit), base.Reason, kept))
	}
}

// withBaseline adds the base result to the tests run after the author.
func withBaseline(after TestRun, base *baselineRecord, cached bool) TestRun {
	if base == nil || after.Outcome == "" || base.Tests.Outcome == "" {
		return after
	}
	after.Baseline = &TestBaseline{Outcome: base.Tests.Outcome, Commit: base.Commit, Cached: cached}
	return after
}

// testsLine is the run log's line for the tests after the author. A failure the base had too is
// said plainly to be there before the change; one the base did not have is the change's.
func testsLine(t TestRun) string {
	s := t.Summary()
	if t.Outcome != TestsFailed || t.Baseline == nil {
		return s
	}
	switch t.Baseline.Outcome {
	case TestsFailed:
		return s + fmt.Sprintf(" They also failed on the unchanged base commit %s, so this failure was there before this change and is not the author's.", shortCommit(t.Baseline.Commit))
	case TestsPassed:
		return s + fmt.Sprintf(" They passed on the unchanged base commit %s, so this change made them fail.", shortCommit(t.Baseline.Commit))
	}
	return s
}

// baseOutcome is what the base tests gave an author run about to start.
type baseOutcome struct {
	rec    *baselineRecord
	cached bool
	// stop, when set, is why the author must not start.
	stop  string
	notes []string
}

// testBase runs the project's tests on the unchanged base, or reads a kept result for the same base
// and environment, before an author starts. It never fails the run itself: anything that keeps the
// base from being tested here (no commit to name it by, an earlier round's changes in the checkout)
// leaves the author to start as before, with a note. Only a base result that is not a pass stops it.
func (d *Daemon) testBase(ctx context.Context, ws *Workspace, sandbox *SandboxPolicy, deadline time.Time) baseOutcome {
	tc, ok := TestCommandFor(ws.Dir)
	if !ok {
		return baseOutcome{}
	}
	commit := ws.Checkout.Head
	key, err := baselineKey(ws.Dir, commit, tc)
	if err != nil {
		return baseOutcome{notes: []string{fmt.Sprintf("Base tests: not run, because the base commit could not be read (%v). The author starts, and its tests are judged without a base result.", err)}}
	}
	release := d.baselines.hold(key)
	defer release()
	if rec, ok := d.baselines.get(key, time.Now()); ok {
		note := fmt.Sprintf("Base tests: kept result for base commit %s on this computer (from %s): %s", shortCommit(commit), rec.At.UTC().Format(time.RFC3339), rec.Tests.Summary())
		return baseOutcome{rec: &rec, cached: true, stop: baselineStops(rec.Tests, commit, true), notes: []string{note}}
	}
	if at, err := checkoutAtBase(ws.Dir); err != nil || !at {
		return baseOutcome{notes: []string{"Base tests: not run, because the checkout already holds changes (an earlier round's work) and this computer keeps no result for its base. The author starts, and its tests are judged without a base result."}}
	}
	// The base gets at most half of what is left, so a slow suite never leaves the author less than
	// half the run's time.
	limit := min(TestTimeout, time.Until(deadline)/2)
	if limit < minTestTime {
		return baseOutcome{notes: []string{"Base tests: not run, because too little of the run's time is left. The author starts, and its tests are judged without a base result."}}
	}
	tr := d.fencedTests(ctx, ws, sandbox, limit, d.baseTests)
	var notes []string
	if rerr := restoreBase(ws.Dir); rerr != nil {
		notes = append(notes, fmt.Sprintf("Base tests: the files they wrote in the checkout could not all be undone (%v); the author's change may include them.", rerr))
	}
	if ctx.Err() != nil || tr.Outcome == "" {
		// Stopped with the run (or nothing ran): nothing is kept, and the run's own end says why.
		return baseOutcome{notes: notes}
	}
	rec := baselineRecord{Commit: commit, Tests: tr, At: time.Now().UTC()}
	if perr := d.baselines.put(key, rec, rec.At); perr != nil {
		d.log.Warn("could not keep the base test result", "err", perr)
	}
	notes = append([]string{fmt.Sprintf("Base tests on the unchanged commit %s, before the author: %s", shortCommit(commit), tr.Summary())}, notes...)
	return baseOutcome{rec: &rec, stop: baselineStops(tr, commit, false), notes: notes}
}

// fencedTests runs the checkout's tests in the author's command sandbox within limit, or through
// hook when a test sets one.
func (d *Daemon) fencedTests(ctx context.Context, ws *Workspace, sandbox *SandboxPolicy, limit time.Duration, hook func(context.Context, *Workspace, *SandboxPolicy, time.Duration) TestRun) TestRun {
	if hook != nil {
		return hook(ctx, ws, sandbox, limit)
	}
	fence, err := newTestFence(ws.Dir, sandbox, d.sandboxPaths(ws))
	if fence != nil {
		defer fence.Close()
	}
	return RunTests(ctx, ws.Dir, fence, err, limit, time.Now)
}

func noticeEvents(now time.Time, texts ...string) []Event {
	var out []Event
	for _, t := range texts {
		out = append(out, Event{Kind: EvNotice, At: now.UTC().Format(time.RFC3339Nano), Text: clipText(t)})
	}
	return out
}
