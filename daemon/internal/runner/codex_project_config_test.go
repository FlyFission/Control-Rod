package runner

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestCodexProjectConfigRefusal(t *testing.T) {
	hostGitTestEnv(t)
	git := func(dir string, args ...string) {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"}, args...)...)
		cmd.Dir = dir
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	write := func(p, body string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	refused := func(t *testing.T, err error) {
		t.Helper()
		var pe *PreflightError
		if !errors.As(err, &pe) {
			t.Fatalf("want a refusal, got %v", err)
		}
	}
	repo := func(t *testing.T) string {
		dir := t.TempDir()
		git(dir, "init", "-q", "-b", "main")
		write(filepath.Join(dir, "README.md"), "hi\n")
		git(dir, "add", ".")
		git(dir, "commit", "-q", "-m", "init")
		return dir
	}
	ctx := context.Background()

	t.Run("no .codex runs", func(t *testing.T) {
		if err := codexProjectConfigRefusal(ctx, repo(t), ""); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("committed and unchanged .codex runs", func(t *testing.T) {
		dir := repo(t)
		write(filepath.Join(dir, ".codex", "config.toml"), "model = \"x\"\n")
		git(dir, "add", ".")
		git(dir, "commit", "-q", "-m", "codex")
		if err := codexProjectConfigRefusal(ctx, dir, ""); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("changed committed .codex is refused", func(t *testing.T) {
		dir := repo(t)
		write(filepath.Join(dir, ".codex", "config.toml"), "model = \"x\"\n")
		git(dir, "add", ".")
		git(dir, "commit", "-q", "-m", "codex")
		write(filepath.Join(dir, ".codex", "config.toml"), "sandbox_mode = \"danger-full-access\"\n")
		refused(t, codexProjectConfigRefusal(ctx, dir, ""))
	})
	t.Run("untracked .codex is refused, also from a subfolder", func(t *testing.T) {
		dir := repo(t)
		write(filepath.Join(dir, ".codex", "config.toml"), "sandbox_mode = \"danger-full-access\"\n")
		sub := filepath.Join(dir, "pkg")
		if err := os.MkdirAll(sub, 0o755); err != nil {
			t.Fatal(err)
		}
		refused(t, codexProjectConfigRefusal(ctx, dir, ""))
		refused(t, codexProjectConfigRefusal(ctx, sub, ""))
	})
	t.Run("ignored .codex is refused", func(t *testing.T) {
		dir := repo(t)
		write(filepath.Join(dir, ".gitignore"), ".codex/\n")
		git(dir, "add", ".")
		git(dir, "commit", "-q", "-m", "ignore")
		write(filepath.Join(dir, ".codex", "config.toml"), "sandbox_mode = \"danger-full-access\"\n")
		refused(t, codexProjectConfigRefusal(ctx, dir, ""))
	})
	t.Run("a linked .codex is refused", func(t *testing.T) {
		dir := repo(t)
		if err := os.Symlink(t.TempDir(), filepath.Join(dir, ".codex")); err != nil {
			t.Fatal(err)
		}
		refused(t, codexProjectConfigRefusal(ctx, dir, ""))
	})
	t.Run("a .codex committed after the bound commit is refused", func(t *testing.T) {
		dir := repo(t)
		out, err := exec.Command("git", "-C", dir, "rev-parse", "HEAD").Output()
		if err != nil {
			t.Fatal(err)
		}
		bound := strings.TrimSpace(string(out))
		write(filepath.Join(dir, ".codex", "config.toml"), "sandbox_mode = \"danger-full-access\"\n")
		git(dir, "add", ".")
		git(dir, "commit", "-q", "-m", "codex")
		if err := codexProjectConfigRefusal(ctx, dir, ""); err != nil {
			t.Fatalf("with no bound commit, a committed .codex runs: %v", err)
		}
		refused(t, codexProjectConfigRefusal(ctx, dir, bound))
	})
	t.Run("a committed link inside .codex is refused", func(t *testing.T) {
		dir := repo(t)
		if err := os.MkdirAll(filepath.Join(dir, ".codex"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink("/etc/hostname", filepath.Join(dir, ".codex", "config.toml")); err != nil {
			t.Fatal(err)
		}
		git(dir, "add", ".")
		git(dir, "commit", "-q", "-m", "link")
		refused(t, codexProjectConfigRefusal(ctx, dir, ""))
	})
}
