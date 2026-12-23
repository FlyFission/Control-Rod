//go:build unix

package runner

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func mustWrite(t *testing.T, path, body string, mode os.FileMode) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), mode); err != nil {
		t.Fatal(err)
	}
}

// Base tests that change where the checkout's .git leads stop the card: nothing is restored through
// another Git folder.
func TestRestoreBaseRefusesAMovedGitLink(t *testing.T) {
	b := checkoutFixture(t)
	link := filepath.Join(b.Path, ".git")
	was, err := os.ReadFile(link)
	if err != nil {
		t.Fatal(err)
	}
	gitIn(t, b.Path, "init", "-q", "--separate-git-dir="+filepath.Join(b.Path, "other"), filepath.Join(b.Path, "new"))
	mustWrite(t, link, "gitdir: "+filepath.Join(b.Path, "other")+"\n", 0o644)
	mustWrite(t, filepath.Join(b.Path, "project.txt"), "changed\n", 0o600)
	if err := restoreBase(b); err == nil || !strings.Contains(err.Error(), "Git directory changed") {
		t.Fatalf("a moved .git was used: %v", err)
	}
	if got, _ := os.ReadFile(filepath.Join(b.Path, "project.txt")); string(got) != "changed\n" {
		t.Fatalf("the checkout was restored through another Git folder: %q", got)
	}
	if err := os.RemoveAll(filepath.Join(b.Path, "new")); err != nil {
		t.Fatal(err)
	}
	mustWrite(t, link, string(was), 0o644)
	if err := restoreBase(b); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(filepath.Join(b.Path, "project.txt")); string(got) != "before\n" {
		t.Fatalf("the base was not restored: %q", got)
	}
}

// A submodule folder filled during the run is not opened as a repository: its settings are not used
// and it stays out of the patch. The author's other changes are still in it.
func TestWorktreePatchLeavesAFilledSubmoduleOut(t *testing.T) {
	b := checkoutFixture(t)
	head := gitIn(t, b.Path, "rev-parse", "HEAD")
	gitIn(t, b.Path, "update-index", "--add", "--cacheinfo", "160000,"+head+",vendor/l[i]b")
	// Ignored as well: a tracked submodule can sit in a folder .gitignore names.
	mustWrite(t, filepath.Join(b.Path, ".gitignore"), "vendor/\n", 0o644)
	gitIn(t, b.Path, "add", ".gitignore")
	gitIn(t, b.Path, "commit", "-q", "-m", "submodule")
	b.Head = gitIn(t, b.Path, "rev-parse", "HEAD")

	marker := filepath.Join(t.TempDir(), "ran")
	sub := filepath.Join(b.Path, "vendor", "l[i]b")
	mustWrite(t, filepath.Join(sub, "f.txt"), "one\n", 0o644)
	mustWrite(t, filepath.Join(sub, ".gitattributes"), "* filter=x\n", 0o644)
	gitIn(t, sub, "init", "-q")
	gitIn(t, sub, "add", ".")
	gitIn(t, sub, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "sub")
	gitIn(t, sub, "config", "filter.x.clean", fmt.Sprintf("sh -c 'touch %s; cat'", marker))
	mustWrite(t, filepath.Join(sub, "f.txt"), "two\n", 0o644)
	mustWrite(t, filepath.Join(b.Path, "project.txt"), "after\n", 0o600)

	patch, err := worktreePatch(context.Background(), b, 0)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(patch), "+after") || strings.Contains(string(patch), "vendor/l[i]b") {
		t.Fatalf("patch:\n%s", patch)
	}
	if _, err := checkoutAtBase(b.Path); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(marker); err == nil {
		t.Fatal("the submodule's own settings were used")
	}
}

// Both fences keep a linked worktree's .git file as it is; a folder without one is unaffected.
func TestGitLinksAreTheWritableFoldersGitFiles(t *testing.T) {
	b := checkoutFixture(t)
	plain, main := t.TempDir(), t.TempDir()
	if err := os.Mkdir(filepath.Join(main, ".git"), 0o755); err != nil {
		t.Fatal(err)
	}
	got := gitLinks([]string{b.Path, plain, main})
	if len(got) != 1 || got[0] != filepath.Join(b.Path, ".git") {
		t.Fatalf("got %v", got)
	}
	prof := grokCommandProfile(&grokBridgeConfig{Workspace: b.Path, RunHome: t.TempDir(), WriteDirs: []string{b.Path}})
	allow := strings.Index(prof, "(allow file-write*\n    (subpath "+sbplString(b.Path)+")")
	deny := strings.Index(prof, "(deny file-write*\n    (literal "+sbplString(got[0])+")")
	if allow < 0 || deny < allow {
		t.Fatalf("the .git file is writable in the macOS profile:\n%s", prof)
	}
}

// In the real test fence the checkout is writable and its .git file is not.
func TestTheRealTestFenceKeepsTheGitLink(t *testing.T) {
	if err := sandboxCheck(exec.LookPath); err != nil {
		if os.Getenv("CI") != "" {
			t.Fatal(err)
		}
		t.Skip(err)
	}
	b := checkoutFixture(t)
	fence, err := newTestFence(b.Path, &SandboxPolicy{}, SandboxPaths{Home: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	defer fence.Close()
	link := filepath.Join(b.Path, ".git")
	was, _ := os.ReadFile(link)
	cmd, err := fence.Command([]string{"/bin/sh", "-c", "echo ok > made.txt; echo x > .git; rm -f .git; mv .git moved; git status --porcelain"}, b.Path)
	if err != nil {
		t.Fatal(err)
	}
	out, _ := cmd.CombinedOutput()
	if _, err := os.Stat(filepath.Join(b.Path, "made.txt")); err != nil {
		t.Fatalf("the fence did not run or the checkout is not writable: %s", out)
	}
	if now, err := os.ReadFile(link); err != nil || string(now) != string(was) {
		t.Fatalf("the .git file changed in the fence: %q %v\n%s", now, err, out)
	}
}
