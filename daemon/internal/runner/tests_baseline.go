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
	"slices"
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
// change, so results made under the old ones are not reused. 2: only passes and real failures are
// kept, with the tree and the command they were made for.
const baselineProfile = "2"

// How long a kept base result is reused. A failing base is checked again sooner, because its cause
// is usually this computer's setup (a locale, shared memory), which the key below cannot see being
// fixed; a rerun of the same card never reuses it, and `controlrod readiness --forget` drops it.
var (
	baselinePassTTL = 7 * 24 * time.Hour
	baselineFailTTL = 30 * time.Minute
)

const (
	baselineFileName   = "test-baselines.json"
	baselineMaxEntries = 256
)

// errBaseline ends an author run before its start because of the base tests: the base failed or
// cannot run here, or the files they wrote could not be undone.
type errBaseline struct{ why string }

func (e errBaseline) Error() string { return e.why }

// TestBaseline is spec ControlRod.Records.TestBaseline.
type TestBaseline struct {
	Outcome string `json:"outcome"`
	Commit  string `json:"commit"`
	Cached  bool   `json:"cached"`
}

// baselineRecord is one kept base result: a pass or a real failure, never a not-run.
type baselineRecord struct {
	Commit string `json:"commit"`
	// Tree is the base commit's tree, so readiness finds the result by tree and command.
	Tree string `json:"tree,omitempty"`
	// PackageID is the card whose run kept a failing result; its own rerun never reuses it.
	PackageID string    `json:"package_id,omitempty"`
	Tests     TestRun   `json:"tests"`
	At        time.Time `json:"at"`
}

func (r baselineRecord) fresh(now time.Time) bool {
	ttl := baselineFailTTL
	if r.Tests.Outcome == TestsPassed {
		ttl = baselinePassTTL
	}
	return !r.At.IsZero() && now.Sub(r.At) < ttl && !r.At.After(now.Add(time.Minute))
}

// baseVerdict is what one run of the base tests means for the author about to start.
type baseVerdict int

const (
	// baseUnknown: no base result (a timeout, a stop, a sandbox that would not start or refused the
	// command). The author starts with a note; nothing is kept.
	baseUnknown baseVerdict = iota
	// basePassed: kept; the author starts.
	basePassed
	// baseFailed: the command ran and exited with a failing status. Kept; the author is stopped.
	baseFailed
	// baseUnrunnable: this computer's toolchain cannot run the tests (a missing or hidden program,
	// status 126 or 127, a package the offline sandbox could not fetch). The author is stopped; not
	// kept, so the next card checks again (these fail fast).
	baseUnrunnable
)

func judgeBase(tr TestRun) baseVerdict {
	switch {
	case tr.Outcome == TestsPassed:
		return basePassed
	case tr.Outcome == TestsFailed && tr.ExitCode != nil:
		return baseFailed
	case tr.Outcome == TestsNotRun && tr.environmental:
		return baseUnrunnable
	}
	return baseUnknown
}

// baselineStore keeps base results in the daemon's home, one file, written whole. A lock file
// beside it (unix) keeps two writers (two daemons, or `controlrod readiness --forget`) from losing
// each other's entries.
type baselineStore struct {
	path string
	mu   sync.Mutex
	// keys holds one slot per environment key, so cards starting together on the same base run the
	// base tests once and the others wait for that result, or for their own stop.
	keysMu sync.Mutex
	keys   map[string]chan struct{}
}

func newBaselineStore(home string) *baselineStore {
	return &baselineStore{path: filepath.Join(home, baselineFileName), keys: map[string]chan struct{}{}}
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

// newest returns the newest fresh result kept for a tree and command, whatever environment made it:
// readiness reads it without rebuilding the daemon's key from its own shell.
func (s *baselineStore) newest(tree string, command []string, now time.Time) (baselineRecord, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var best baselineRecord
	found := false
	for _, r := range s.read() {
		if r.Tree != tree || !slices.Equal(r.Tests.Command, command) || !r.fresh(now) {
			continue
		}
		if !found || r.At.After(best.At) {
			best, found = r, true
		}
	}
	return best, found
}

// update changes the kept results under the store's locks, in this process and on the file.
func (s *baselineStore) update(change func(map[string]baselineRecord)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return err
	}
	unlock, err := lockFile(s.path + ".lock")
	if err != nil {
		return err
	}
	defer unlock()
	m := s.read()
	change(m)
	b, err := json.MarshalIndent(struct {
		Entries map[string]baselineRecord `json:"entries"`
	}{m}, "", " ")
	if err != nil {
		return err
	}
	return writeFileAtomic(s.path, b)
}

// put keeps r under key, dropping stale results and the oldest beyond baselineMaxEntries.
func (s *baselineStore) put(key string, r baselineRecord, now time.Time) error {
	return s.update(func(m map[string]baselineRecord) {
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
	})
}

// forget drops every kept result and says how many there were.
func (s *baselineStore) forget() (int, error) {
	n := 0
	err := s.update(func(m map[string]baselineRecord) {
		n = len(m)
		clear(m)
	})
	return n, err
}

// ForgetBaselines drops every base test result kept in daemonHome (`controlrod readiness
// --forget`), so the next card on each base runs the tests again.
func ForgetBaselines(daemonHome string) (int, error) {
	return newBaselineStore(daemonHome).forget()
}

// hold takes key's slot, waiting while another card holds it, until ctx ends; the returned func
// lets it go.
func (s *baselineStore) hold(ctx context.Context, key string) (func(), error) {
	s.keysMu.Lock()
	slot, ok := s.keys[key]
	if !ok {
		slot = make(chan struct{}, 1)
		s.keys[key] = slot
	}
	s.keysMu.Unlock()
	select {
	case slot <- struct{}{}:
		return func() { <-slot }, nil
	case <-ctx.Done():
		return nil, context.Cause(ctx)
	}
}

// baselineKey names the environment a base result holds for: the base commit's tree (which covers
// the lockfiles and the files that choose the command), the command, the programs it and the usual
// runtimes resolve to on this computer (path, size and modification time: a new version is a new
// file, and nothing is run to ask), the locale the fence passes on, the OS and the gate's profile.
// It also returns the tree.
func baselineKey(dir, commit string, tc TestCommand) (key, tree string, err error) {
	if commit == "" {
		return "", "", errors.New("the checkout has no bound commit")
	}
	raw, err := checkoutGitRaw(dir, "rev-parse", "--verify", commit+"^{tree}")
	if err != nil {
		return "", "", err
	}
	tree = strings.TrimSpace(string(raw))
	h := sha256.New()
	line := func(k, v string) { fmt.Fprintf(h, "%s=%q\n", k, v) }
	line("profile", baselineProfile)
	line("os", runtime.GOOS+"/"+runtime.GOARCH)
	line("tree", tree)
	line("command", strings.Join(tc.argv(), "\x00"))
	line("chosen_by", tc.ChosenBy)
	pathList := setupPath(os.Getenv("PATH"), dir)
	line("tool", toolIdentity(resolveTool(dir, tc.Bin, pathList)))
	for _, name := range []string{"node", "go", "cargo", "python3", "uv", "bun", "pnpm", "npm", "bash"} {
		// Through a version manager's shim to the program it selects, as the tests run it.
		line("runtime:"+name, toolIdentity(resolveTool(dir, name, pathList)))
	}
	for _, k := range []string{"LANG", "LC_ALL", "LC_CTYPE"} {
		line("env:"+k, os.Getenv(k))
	}
	return hex.EncodeToString(h.Sum(nil)), tree, nil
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
// The run folders, and the package folders setup installs (node_modules, .venv), are left out: a
// repository that does not ignore node_modules is still at its base after setup, and the base tests
// leave what setup installed in place for the author.
var runDirsExcluded = []string{"--", ".", ":(exclude,glob).controlrod-run-*", ":(exclude,glob).controlrod-run-*/**",
	":(exclude,glob)**/node_modules", ":(exclude,glob)**/node_modules/**", ":(exclude,glob).venv", ":(exclude,glob).venv/**"}

// checkoutAtBase reports whether the checkout holds exactly its commit: no changed tracked file and
// no new file git does not ignore (the run folders aside). An earlier round's work, or a file the
// person left, means the tests here would not be the base's.
func checkoutAtBase(dir string) (bool, error) {
	out, err := checkoutGitRaw(dir, append([]string{"status", "--porcelain=v1", "-z", "--untracked-files=normal", "--ignore-submodules=dirty"}, runDirsExcluded...)...)
	if err != nil {
		return false, err
	}
	return len(out) == 0, nil
}

// restoreBase puts a checkout that was at its base back there after the base tests: tracked files
// the tests changed are restored and files they created that git does not ignore are removed, so the
// author starts on the commit and the author's change holds nothing the base tests wrote. Ignored
// files (installed packages, caches) stay. The checkout must still lead to its bound Git folder:
// nothing is read or restored through any other.
func restoreBase(b *CheckoutBinding) error {
	if err := checkoutGitDirs(b); err != nil {
		return err
	}
	dir := b.Path
	at, err := checkoutAtBase(dir)
	if err != nil {
		return fmt.Errorf("reading the checkout's status: %w", err)
	}
	if at {
		return nil
	}
	if _, err := checkoutGitRaw(dir, append([]string{"checkout"}, runDirsExcluded...)...); err != nil {
		return fmt.Errorf("restoring the tracked files: %w", err)
	}
	if _, err := checkoutGitRaw(dir, append([]string{"clean", "-f", "-d"}, runDirsExcluded...)...); err != nil {
		return fmt.Errorf("removing the new files: %w", err)
	}
	if at, err := checkoutAtBase(dir); err != nil {
		return fmt.Errorf("reading the checkout's status: %w", err)
	} else if !at {
		return errors.New("the checkout still differs from its commit")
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
// keptAt is when a kept result was made, nil when the tests ran for this card.
func baselineStops(base TestRun, commit string, keptAt *time.Time) string {
	cmd := strings.Join(base.Command, " ")
	switch judgeBase(base) {
	case baseFailed:
		kept := ""
		if keptAt != nil {
			kept = fmt.Sprintf(" This result was kept from %s for the same files and environment; `controlrod readiness --forget` clears it.", keptAt.UTC().Format(time.RFC3339))
		}
		return clipReason(fmt.Sprintf("The project's tests already fail on the unchanged base commit %s in this computer's sandbox (%s exited with status %d), so the author was not started and no agent run was spent. Fix the base or this computer's setup, then run this card again (a rerun tests the base again).%s", shortCommit(commit), cmd, *base.ExitCode, kept))
	case baseUnrunnable:
		return clipReason(fmt.Sprintf("The project's tests cannot run on the unchanged base commit %s in this computer's sandbox, so the author was not started and no agent run was spent. Fix this computer's setup, then run this card again. %s", shortCommit(commit), base.Reason))
	}
	return ""
}

// withBaseline adds the base result to the tests run after the author.
func withBaseline(after TestRun, base *baselineRecord, cached bool) TestRun {
	if base == nil || after.Outcome == "" || base.Tests.Outcome == "" {
		return after
	}
	after.Baseline = &TestBaseline{Outcome: base.Tests.Outcome, Commit: base.Commit, Cached: cached}
	return after
}

// testsLine is the run log's line for the tests after the author. A failure on a base that passed
// says so, with the date of a kept result (keptAt, zero when the base ran for this card); it does
// not claim the change caused it, since a flaky test can fail either way.
func testsLine(t TestRun, keptAt time.Time) string {
	s := t.Summary()
	if t.Outcome != TestsFailed || t.Baseline == nil || t.Baseline.Outcome != TestsPassed {
		return s
	}
	when := "before the author started"
	if !keptAt.IsZero() {
		when = "in a result kept from " + keptAt.UTC().Format(time.RFC3339)
	}
	return s + fmt.Sprintf(" They passed on the unchanged base commit %s, %s.", shortCommit(t.Baseline.Commit), when)
}

// baseOutcome is what the base tests gave an author run about to start.
type baseOutcome struct {
	rec    *baselineRecord
	cached bool
	// keptAt is when a kept result was made; zero when the tests ran for this card.
	keptAt time.Time
	// stop, when set, is why the author must not start.
	stop  string
	notes []string
}

// testBase runs the project's tests on the unchanged base, or reads a kept result for the same base
// and environment, before an author starts. It never fails the run itself: anything that keeps the
// base from being tested here (no commit to name it by, an earlier round's changes in the checkout,
// a timeout, a stop, a sandbox that would not start) leaves the author to start as before, with a
// note, and keeps nothing. Only a real failure, or a toolchain this computer lacks, stops it; only a
// pass or a real failure is kept, and not when this run's setup did not install everything
// (setupFailed). pkg is the card's package: a failing result it kept is never reused for it.
func (d *Daemon) testBase(ctx context.Context, ws *Workspace, sandbox *SandboxPolicy, deadline time.Time, pkg string, setupFailed bool) baseOutcome {
	tc, ok := TestCommandFor(ws.Dir)
	if !ok {
		return baseOutcome{}
	}
	commit := ws.Checkout.Head
	key, tree, err := baselineKey(ws.Dir, commit, tc)
	if err != nil {
		return baseOutcome{notes: []string{fmt.Sprintf("Base tests: not run, because the base commit could not be read (%v). The author starts, and its tests are judged without a base result.", err)}}
	}
	release, herr := d.baselines.hold(ctx, key)
	if herr != nil {
		return baseOutcome{notes: []string{"Base tests: not run, because the run was stopped while another card ran them on the same base. Nothing was kept."}}
	}
	defer release()
	var notes []string
	if rec, ok := d.baselines.get(key, time.Now()); ok {
		if rec.Tests.Outcome != TestsPassed && pkg != "" && rec.PackageID == pkg {
			notes = append(notes, fmt.Sprintf("Base tests: the failing result kept from %s was this card's own, so they run again for this rerun.", rec.At.UTC().Format(time.RFC3339)))
		} else {
			// Kept for the same tree, possibly under another commit: name the one this card is on.
			rec.Commit = commit
			note := fmt.Sprintf("Base tests: kept result for the same files as base commit %s on this computer (from %s): %s", shortCommit(commit), rec.At.UTC().Format(time.RFC3339), rec.Tests.Summary())
			at := rec.At
			return baseOutcome{rec: &rec, cached: true, keptAt: at, stop: baselineStops(rec.Tests, commit, &at), notes: []string{note}}
		}
	}
	if at, err := checkoutAtBase(ws.Dir); err != nil || !at {
		return baseOutcome{notes: append(notes, "Base tests: not run, because the checkout already holds changes (an earlier round's work) and this computer keeps no result for its base. The author starts, and its tests are judged without a base result.")}
	}
	// The base gets at most half of what is left, so a slow suite never leaves the author less than
	// half the run's time.
	limit := min(TestTimeout, time.Until(deadline)/2)
	if limit < minTestTime {
		return baseOutcome{notes: append(notes, "Base tests: not run, because too little of the run's time is left. The author starts, and its tests are judged without a base result.")}
	}
	tr := d.fencedTests(ctx, ws, sandbox, limit, d.baseTests)
	restoreErr := restoreBase(ws.Checkout)
	notUndone := ""
	if restoreErr != nil {
		notUndone = clipReason(fmt.Sprintf("The files the base tests wrote in the checkout could not be undone (%v), so the author was not started: its change would have included them. No agent run was spent; run this card again.", restoreErr))
	}
	if ctx.Err() != nil || tr.Outcome == "" {
		// Stopped with the run (or nothing ran): nothing is kept, and the run's own end says why.
		if ctx.Err() != nil {
			notUndone = ""
		}
		return baseOutcome{stop: notUndone, notes: append(notes, "Base tests: stopped with the run; nothing was kept.")}
	}
	notes = append(notes, fmt.Sprintf("Base tests on the unchanged commit %s, before the author: %s", shortCommit(commit), tr.Summary()))
	out := baseOutcome{notes: notes}
	verdict := judgeBase(tr)
	switch verdict {
	case baseUnknown:
		out.notes = append(out.notes, "Base tests: no base result, so the author starts, and its tests are judged without one. Nothing was kept.")
	case baseUnrunnable:
		out.stop = baselineStops(tr, commit, nil)
	case basePassed, baseFailed:
		rec := baselineRecord{Commit: commit, Tree: tree, Tests: tr, At: time.Now().UTC()}
		if verdict == baseFailed {
			rec.PackageID = pkg
			out.stop = baselineStops(tr, commit, nil)
		}
		out.rec = &rec
		if setupFailed {
			out.notes = append(out.notes, "Base tests: this result was not kept, because setup did not install everything this time.")
		} else if perr := d.baselines.put(key, rec, rec.At); perr != nil {
			d.log.Warn("could not keep the base test result", "err", perr)
		}
	}
	if out.stop == "" {
		out.stop = notUndone
	}
	return out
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
