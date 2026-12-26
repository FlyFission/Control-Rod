package runner

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// The daemon's patch carries edits, new files, deletions and binary files, leaves out ignored files
// and the run's own directories, and touches neither the real index nor HEAD.
func TestWorktreePatchTakesTheAuthorsChangesFromTheCheckout(t *testing.T) {
	b := checkoutFixture(t)
	write := func(name, body string) {
		t.Helper()
		p := filepath.Join(b.Path, name)
		if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("project.txt", "after\n")
	write("src/new.go", "package src\n")
	write("logo.bin", "\x00\x01\x02binary")
	write(".gitignore", "ignored.log\n")
	write("ignored.log", "noise\n")
	write(".controlrod-run-r1/out/RESPONSE.md", "run output\n")
	write(".controlrod-run-r1/inputs/BRIEF.md", "brief\n")
	statusBefore := gitIn(t, b.Path, "status", "--porcelain")

	patch, err := worktreePatch(context.Background(), b, 0)
	if err != nil {
		t.Fatal(err)
	}
	p := string(patch)
	for _, want := range []string{"diff --git a/project.txt b/project.txt", "+after", "b/src/new.go", "b/logo.bin", "GIT binary patch", "b/.gitignore"} {
		if !strings.Contains(p, want) {
			t.Fatalf("patch lacks %q:\n%s", want, p)
		}
	}
	for _, never := range []string{"b/ignored.log", ".controlrod-run-"} {
		if strings.Contains(p, never) {
			t.Fatalf("patch carries %q:\n%s", never, p)
		}
	}
	if got := gitIn(t, b.Path, "status", "--porcelain"); got != statusBefore {
		t.Fatalf("the real index changed:\nbefore %q\nafter  %q", statusBefore, got)
	}
	if head := gitIn(t, b.Path, "rev-parse", "HEAD"); head != b.Head {
		t.Fatalf("HEAD moved to %s", head)
	}

	// The patch applies cleanly to the bound commit in a fresh worktree.
	fresh := filepath.Join(b.Root, "fresh")
	gitIn(t, filepath.Join(b.Root, "repo"), "worktree", "add", "--detach", fresh, b.Head)
	pf := filepath.Join(t.TempDir(), "p.patch")
	if err := os.WriteFile(pf, patch, 0o600); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("git", "apply", "--index", pf)
	cmd.Dir = fresh
	cmd.Env = append(HostGitEnv(os.Environ()), "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_CONFIG_SYSTEM="+os.DevNull)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("patch does not apply: %v: %s", err, out)
	}
	if got, _ := os.ReadFile(filepath.Join(fresh, "src", "new.go")); string(got) != "package src\n" {
		t.Fatalf("applied new file = %q", got)
	}
}

func TestWorktreePatchDeletionAndLimit(t *testing.T) {
	b := checkoutFixture(t)
	if err := os.Remove(filepath.Join(b.Path, "project.txt")); err != nil {
		t.Fatal(err)
	}
	patch, err := worktreePatch(context.Background(), b, 0)
	if err != nil || !strings.Contains(string(patch), "deleted file mode") {
		t.Fatalf("deletion not carried: %v\n%s", err, patch)
	}
	if _, err := worktreePatch(context.Background(), b, 10); err == nil || !strings.Contains(err.Error(), "byte limit") {
		t.Fatalf("over-limit patch accepted: %v", err)
	}
}

func TestWorktreePatchUnchangedCheckoutIsEmpty(t *testing.T) {
	b := checkoutFixture(t)
	patch, err := worktreePatch(context.Background(), b, 0)
	if err != nil || len(patch) != 0 {
		t.Fatalf("unchanged checkout gave %q, %v", patch, err)
	}
}

func TestWithWorktreePatchReplacesTheAgentsPatch(t *testing.T) {
	c := newCaptured()
	c.Raw["RESPONSE.md"] = []byte("done")
	c.Files = append(c.Files, NamedFile{Name: "RESPONSE.md"}, NamedFile{Name: AuthorPatchName})
	c.Arts = append(c.Arts, Artifact{Path: "RESPONSE.md"}, Artifact{Path: AuthorPatchName})
	c.Raw[AuthorPatchName] = []byte("stale")
	if note := withWorktreePatch(c, []byte("real")); note == "" {
		t.Fatal("a differing agent patch was not reported")
	}
	if string(c.Raw[AuthorPatchName]) != "real" || len(c.Files) != 2 || len(c.Arts) != 2 {
		t.Fatalf("outputs = %+v", c)
	}
	if note := withWorktreePatch(c, []byte("real")); note != "" {
		t.Fatalf("a matching patch was reported: %s", note)
	}
	withWorktreePatch(c, nil)
	if _, ok := c.Raw[AuthorPatchName]; ok || len(c.Files) != 1 || len(c.Arts) != 1 {
		t.Fatalf("an empty change left a patch: %+v", c)
	}
}

// End to end: a fake author that only edits a file delivers changes.patch without writing one.
func TestCheckoutAuthorThatOnlyEditsDeliversAPatch(t *testing.T) {
	b := checkoutFixture(t)
	d := quietDaemon(t)
	comp, err := d.execute(context.Background(), authorCheckoutJob(t, "edit-only", b, checkoutEditScript))
	if err != nil || comp.Status != "succeeded" {
		t.Fatalf("run: %+v %v", comp, err)
	}
	var patch string
	for _, f := range comp.Outputs {
		if f.Name == AuthorPatchName {
			patch = f.ContentBase64
		}
	}
	if patch == "" {
		t.Fatalf("no %s in outputs: %+v", AuthorPatchName, comp.Outputs)
	}
}
