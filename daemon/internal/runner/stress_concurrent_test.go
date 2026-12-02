//go:build unix

package runner

/*
The repeatable concurrent qualification (issue #119). Seven jobs run at once across independent
worktrees of one shared repository: every run edits the same file (overlapping files), every run
reads a shared repository resource, and all seven share one Git common directory. A run may reach
only its own worktree: the shared base and every other worktree must stay untouched, and nothing
may be silently overwritten. A cancelled run among them must leave no process behind and no
effect on its neighbours. Two runs whose edits to one file conflict keep both their artifacts:
Control Rod merges nothing, so the conflict is a person's review item, with the patches preserved.
*/

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const concurrentRuns = 7

// stressRepo builds one base repository with the file every run edits (project.txt) and one every
// run only reads (shared.txt), plus n worktrees on their own branches from the same commit. It
// returns the checkout binding for each worktree, as the control plane materialized it.
func stressRepo(t *testing.T, n int) []*CheckoutBinding {
	t.Helper()
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", home)
	root := filepath.Join(home, "projects")
	if err := os.Mkdir(root, 0o700); err != nil {
		t.Fatal(err)
	}
	base := filepath.Join(root, "repo")
	if err := os.Mkdir(base, 0o700); err != nil {
		t.Fatal(err)
	}
	git := func(dir string, args ...string) string {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = dir
		cmd.Env = append(HostGitEnv(os.Environ()), "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_CONFIG_SYSTEM="+os.DevNull)
		b, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %s: %v", args, b, err)
		}
		return strings.TrimSpace(string(b))
	}
	git(base, "init", "-b", "main")
	git(base, "config", "user.name", "Test User")
	git(base, "config", "user.email", "test@example.com")
	if err := os.WriteFile(filepath.Join(base, "project.txt"), []byte("before\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(base, "shared.txt"), []byte("the one shared resource\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	git(base, "add", "project.txt", "shared.txt")
	git(base, "-c", "commit.gpgsign=false", "-c", "core.hooksPath="+os.DevNull, "commit", "-m", "fixture")
	bindings := make([]*CheckoutBinding, n)
	for i := range bindings {
		path := filepath.Join(root, fmt.Sprintf("task-%d", i+1))
		branch := fmt.Sprintf("cr/task-%d", i+1)
		git(base, "worktree", "add", "-b", branch, path)
		bindings[i] = &CheckoutBinding{
			Repo: "repo", Root: root, Path: path, Branch: branch,
			Head: git(path, "rev-parse", "HEAD"), GitDir: git(path, "rev-parse", "--absolute-git-dir"),
			CommonDir: git(path, "rev-parse", "--path-format=absolute", "--git-common-dir"),
		}
	}
	return bindings
}

// stressJob builds one author job bound to a worktree. Its script waits on the barrier file (so
// all seven executions overlap by construction, not by timing luck), writes its own line into the
// overlapping file, copies the shared resource into its own out directory, and makes a real patch
// of its own edit with git diff, read-only, the way an author run's patch would look. The run
// directory is this run's own, so the script reaches it by relative path.
func stressJob(b *CheckoutBinding, id, hang, barrier string) *Job {
	script := "#!/bin/sh\nset -eu\n"
	script += fmt.Sprintf("while [ ! -e %q ]; do sleep 0.05; done\n", barrier)
	script += fmt.Sprintf("printf 'run-%s\\n' > project.txt\n", id)
	script += fmt.Sprintf("cp shared.txt .controlrod-run-%s/out/shared-copy.txt\n", id)
	script += fmt.Sprintf("git diff > .controlrod-run-%s/out/changes.patch\n", id)
	script += fmt.Sprintf("touch .controlrod-run-%s/out/wrote\n", id)
	script += "sleep 0.4\n"
	if hang != "" {
		script += hang
	}
	run := testRun(id, "author")
	run.Checkout = b
	job := &Job{Run: run, Inputs: []NamedFile{
		{Name: "BRIEF.md", ContentBase64: b64("Edit project.txt")},
		{Name: "FAKE.sh", ContentBase64: b64(script)},
	}}
	job.Claim.LeaseExpiresAt = time.Now().Add(time.Hour).Format(time.RFC3339Nano)
	return job
}

// TestSevenConcurrentRunsAcrossWorktreesStayIsolated is the repeatable stress suite: seven jobs at
// once, the third cancelled mid-flight, overlapping edits to one file, one shared read-only
// resource, one shared Git common directory. No run may write outside its own worktree; the
// cancelled run leaves no process behind; custody is exclusive under load and re-claimable after
// release; and the conflicting edits of two runs both survive as review artifacts, merged by no one.
func TestSevenConcurrentRunsAcrossWorktreesStayIsolated(t *testing.T) {
	bindings := stressRepo(t, concurrentRuns)

	type result struct {
		ws  *Workspace
		err error
	}
	results := make([]result, concurrentRuns)
	receipts := make([]*SpawnReceipt, concurrentRuns)
	var started atomic.Int64
	// One work root for all seven, as one daemon has: checkout custody is keyed under it.
	prepRoot := t.TempDir()
	barrier := filepath.Join(bindings[0].Root, "barrier")
	var wg sync.WaitGroup
	ctxHang, cancelHang := context.WithCancel(context.Background())
	for i := range bindings {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			id := fmt.Sprintf("stress-%d", i+1)
			hang := ""
			if i == 2 {
				hang = "sleep 30\n"
			}
			job := stressJob(bindings[i], id, hang, barrier)
			ws, err := Prepare(prepRoot, job)
			if err != nil {
				results[i] = result{err: err}
				return
			}
			cmd, err := Command(RuntimeFake, job.Run, ws, testPolicy(), SandboxPaths{Workspace: ws.Dir})
			if err != nil {
				ws.releaseCheckout()
				results[i] = result{err: err}
				return
			}
			ctx := context.Background()
			if i == 2 {
				ctx = ctxHang
			}
			err = Execute(ctx, cmd, func(string) {}, ExecHooks{
				Started: func(pid int) (*SpawnReceipt, error) {
					r, rerr := NewReceipt(id, "tok", pid, pid, Unit{Mode: ContainGroup})
					if rerr == nil {
						receipts[i] = &r
						started.Add(1)
					}
					return &r, rerr
				},
				Timings: StopTimings{AfterHangup: 100 * time.Millisecond, Grace: 100 * time.Millisecond},
			})
			results[i] = result{ws: ws, err: err}
		}(i)
	}

	// All seven hold at the barrier until every one of them is a live process, so their overlap is
	// by construction. Cancellation waits until every run has written its outputs, so a slow worker
	// cannot kill the hanging run before those writes.
	deadline := time.Now().Add(30 * time.Second)
	for started.Load() < concurrentRuns {
		if time.Now().After(deadline) {
			t.Fatalf("only %d of %d runs started within 30 s", started.Load(), concurrentRuns)
		}
		time.Sleep(5 * time.Millisecond)
	}
	if err := os.WriteFile(barrier, []byte("go\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	wroteDeadline := time.Now().Add(30 * time.Second)
	for i := range bindings {
		wrote := filepath.Join(bindings[i].Path, ".controlrod-run-stress-"+fmt.Sprint(i+1), "out", "wrote")
		for {
			if _, err := os.Stat(wrote); err == nil {
				break
			}
			if time.Now().After(wroteDeadline) {
				t.Fatalf("run stress-%d did not write its outputs within 30 s of the barrier", i+1)
			}
			time.Sleep(5 * time.Millisecond)
		}
	}
	cancelHang()
	wg.Wait()

	// Every run ended: six on their own, the seventh by its cancellation.
	for i, r := range results {
		id := fmt.Sprintf("stress-%d", i+1)
		if r.ws == nil {
			t.Fatalf("run %s never prepared: %v", id, r.err)
		}
		if i == 2 {
			if !errors.Is(r.err, context.Canceled) {
				t.Errorf("the cancelled run ended with %v, not its cancellation", r.err)
			}
		} else if r.err != nil {
			t.Errorf("run %s failed: %v", id, r.err)
		}
		// No orphaned processes, asserted without stopping anything: a group that still has
		// members here was left behind by the run's own path, not by this check.
		if receipts[i] == nil {
			t.Fatalf("run %s left no spawn receipt", id)
		}
		if groupExists(receipts[i].PGID) {
			t.Errorf("run %s left processes behind", id)
		}
	}

	// No cross-worktree writes and no silent overwrites: each worktree carries only its own run's
	// line, the shared resource is untouched everywhere, and the shared base never moved.
	for i, b := range bindings {
		id := fmt.Sprintf("stress-%d", i+1)
		if got := stressRead(t, filepath.Join(b.Path, "project.txt")); got != "run-"+id+"\n" {
			t.Errorf("worktree %d shows %q, not only its own run's edit", i+1, got)
		}
		if got := stressRead(t, filepath.Join(b.Path, "shared.txt")); got != "the one shared resource\n" {
			t.Errorf("worktree %d's shared resource changed: %q", i+1, got)
		}
		if got := stressRead(t, filepath.Join(b.Path, ".controlrod-run-"+id, "out", "shared-copy.txt")); got != "the one shared resource\n" {
			t.Errorf("run %s did not read the shared resource into its own output: %q", id, got)
		}
		patch := stressRead(t, filepath.Join(b.Path, ".controlrod-run-"+id, "out", "changes.patch"))
		if !strings.Contains(patch, "project.txt") || !strings.Contains(patch, "run-"+id) {
			t.Errorf("run %s's patch is not a real patch of its own edit: %q", id, patch)
		}
	}
	if got := stressRead(t, filepath.Join(bindings[0].Root, "repo", "project.txt")); got != "before\n" {
		t.Errorf("the shared base was edited: %q", got)
	}
	if got := stressRead(t, filepath.Join(bindings[0].Root, "repo", "shared.txt")); got != "the one shared resource\n" {
		t.Errorf("the shared base's resource was edited: %q", got)
	}

	// The conflicting pair kept both patches and merged neither: git itself reports the overlap of
	// runs 1 and 2 as a conflict, and each run's own patch refuses the other's tree, so the person
	// reviewing it has two preserved artifacts that genuinely collide.
	stressAssertConflict(t,
		filepath.Join(bindings[0].Root, "repo", "project.txt"),
		filepath.Join(bindings[0].Path, "project.txt"),
		filepath.Join(bindings[1].Path, "project.txt"),
		bindings[0].Path, filepath.Join(bindings[0].Path, ".controlrod-run-stress-1", "out", "changes.patch"),
		bindings[1].Path, filepath.Join(bindings[1].Path, ".controlrod-run-stress-2", "out", "changes.patch"))

	// Custody under load: while all seven hold their checkouts, an eighth run on the first
	// checkout is refused, not shared with.
	eighth := stressJob(bindings[0], "stress-8th", "", barrier)
	if _, err := Prepare(prepRoot, eighth); err == nil {
		t.Fatal("an eighth run took a checkout another run still held")
	} else if !strings.Contains(err.Error(), "already in use") {
		t.Fatalf("the eighth run was refused for the wrong reason: %v", err)
	}
	if _, err := os.Lstat(filepath.Join(bindings[0].Path, ".controlrod-run-stress-8th")); !os.IsNotExist(err) {
		t.Fatal("the refused run left a directory in another run's checkout")
	}

	// Cleanup with custody: release releases, every run directory goes, and the checkout is
	// claimable again by a later run.
	for i, r := range results {
		if r.ws != nil {
			r.ws.releaseCheckout()
		}
		if _, err := os.Lstat(filepath.Join(bindings[i].Path, ".controlrod-run-stress-"+fmt.Sprint(i+1))); !os.IsNotExist(err) {
			t.Errorf("worktree %d still holds a released run's directory", i+1)
		}
	}
	ninth := stressJob(bindings[0], "stress-9th", "", barrier)
	ws, err := Prepare(prepRoot, ninth)
	if err != nil {
		t.Fatalf("the checkout stayed locked after its run released it: %v", err)
	}
	ws.releaseCheckout()
}

// stressRead reads a file as one string, failing the test on any error.
func stressRead(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// stressAssertConflict proves two edits to one file really do collide, and that nothing merged
// them: git's own three-way file merge of base, ours and theirs reports a conflict, and each run's
// own review artifact refuses to apply onto the other run's tree.
func stressAssertConflict(t *testing.T, base, ours, theirs, worktreeA, patchA, worktreeB, patchB string) {
	t.Helper()
	dir := t.TempDir()
	cur := filepath.Join(dir, "ours")
	bas := filepath.Join(dir, "base")
	oth := filepath.Join(dir, "theirs")
	for pair, dst := range map[string]string{ours: cur, base: bas, theirs: oth} {
		b, err := os.ReadFile(pair)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(dst, b, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	cmd := exec.Command("git", "merge-file", "-p", cur, bas, oth)
	out, err := cmd.Output()
	if err == nil {
		t.Fatalf("the overlapping edits were not a conflict; merged to:\n%s", out)
	}
	exit, ok := err.(*exec.ExitError)
	if !ok || exit.ExitCode() < 0 {
		t.Fatalf("git merge-file did not report a conflict, it failed: %v", err)
	}
	for _, pair := range [][2]string{{patchB, worktreeA}, {patchA, worktreeB}} {
		apply := exec.Command("git", "apply", "--check", pair[0])
		apply.Dir = pair[1]
		if b, aerr := apply.CombinedOutput(); aerr == nil {
			t.Fatalf("a run's patch applied cleanly onto the other run's tree; the overlap was not a conflict: %s", b)
		}
	}
}

// TestAWorktreeBranchCannotBeTakenTwice pins the branch-collision guard upstream of the daemon:
// git refuses a second worktree on a branch another worktree already has checked out, the same
// form the materializer uses (`worktree add <path> <branch>`, no -b), so two runs can never be
// handed the same branch silently.
func TestAWorktreeBranchCannotBeTakenTwice(t *testing.T) {
	bindings := stressRepo(t, 2)
	path := filepath.Join(bindings[0].Root, "imposter")
	cmd := exec.Command("git", "worktree", "add", path, bindings[0].Branch)
	cmd.Dir = filepath.Join(bindings[0].Root, "repo")
	cmd.Env = append(HostGitEnv(os.Environ()), "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_CONFIG_SYSTEM="+os.DevNull)
	b, err := cmd.CombinedOutput()
	if err == nil {
		t.Fatalf("git allowed a second worktree on %s: %s", bindings[0].Branch, b)
	}
	if !strings.Contains(string(b), "already used by worktree") {
		t.Fatalf("the branch collision was not the checked-out refusal: %s (%v)", b, err)
	}
	if _, serr := os.Stat(path); serr == nil {
		t.Fatal("a refused worktree was created anyway")
	}
}
