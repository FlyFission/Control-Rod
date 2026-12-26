//go:build unix

package runner

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// A plain folder's card (services/api/src/folder-history.ts) works in a linked worktree of the
// history repository Control Rod keeps at <root>/.worktrees/.history/<name>. This holds the daemon's
// own checks to that layout without changing them: the binding validates, sits inside the home
// folder outside a dot folder, keeps Git administration outside the checkout, and survives a run.
func TestCheckoutBindsAPlainFoldersHistoryWorktree(t *testing.T) {
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", home)
	root := filepath.Join(home, "projects")
	folder := filepath.Join(root, "proposal")
	if err := os.MkdirAll(folder, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(folder, "scope.md"), []byte("phase one\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	history := filepath.Join(root, ".worktrees", ".history", "proposal")
	if err := os.MkdirAll(history, 0o700); err != nil {
		t.Fatal(err)
	}
	git := func(dir string, extra []string, args ...string) string {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = dir
		cmd.Env = append(append(HostGitEnv(os.Environ()), "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_CONFIG_SYSTEM="+os.DevNull,
			"GIT_AUTHOR_NAME=Control Rod", "GIT_AUTHOR_EMAIL=controlrod@localhost", "GIT_COMMITTER_NAME=Control Rod", "GIT_COMMITTER_EMAIL=controlrod@localhost"), extra...)
		b, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %s: %v", args, b, err)
		}
		return strings.TrimSpace(string(b))
	}
	git(history, nil, "init", "-q", "-b", "main")
	snap := []string{"GIT_DIR=" + filepath.Join(history, ".git"), "GIT_WORK_TREE=" + folder}
	git(folder, snap, "add", "-A")
	git(folder, snap, "-c", "commit.gpgsign=false", "-c", "core.hooksPath="+os.DevNull, "commit", "-q", "-m", "Snapshot of the folder")
	path := filepath.Join(root, ".worktrees", "proposal", "cr-scope")
	git(history, nil, "worktree", "add", "-q", "-b", "cr/scope", path, "main")

	b := &CheckoutBinding{Repo: "proposal", Root: root, Path: path, Branch: "cr/scope", Head: git(path, nil, "rev-parse", "HEAD"),
		GitDir: git(path, nil, "rev-parse", "--absolute-git-dir"), CommonDir: git(path, nil, "rev-parse", "--path-format=absolute", "--git-common-dir")}
	if b.CommonDir != filepath.Join(history, ".git") {
		t.Fatalf("common dir %q, want the history repository's", b.CommonDir)
	}
	if err := validateCheckout(b); err != nil {
		t.Fatalf("refused a plain folder's card worktree: %v", err)
	}
	at := SandboxPaths{Home: home, DaemonHome: filepath.Join(home, ".controlrod")}
	if err := validateCheckoutHost(b, at, testPolicy()); err != nil {
		t.Fatalf("refused a plain folder's card worktree on the host: %v", err)
	}
	if err := os.WriteFile(filepath.Join(path, "scope.md"), []byte("phase one, tightened\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := checkoutAfterRun(b); err != nil {
		t.Fatalf("a run's edits were read as a changed checkout: %v", err)
	}
	// The person's folder holds no Git administration at any point.
	if _, err := os.Lstat(filepath.Join(folder, ".git")); !os.IsNotExist(err) {
		t.Fatalf("the plain folder got a .git: %v", err)
	}
}
