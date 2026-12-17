//go:build unix

package runner

import (
	"context"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// realTestFence is the fence the daemon uses, under a policy that denies the home folder, or a
// skip where this host cannot sandbox commands.
func realTestFence(t *testing.T, dir string) TestFence {
	t.Helper()
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		t.Skip("no home folder")
	}
	f, err := newTestFence(dir, &SandboxPolicy{DeniedRead: []string{"~"}}, SandboxPaths{Home: home})
	if err != nil {
		t.Skipf("no command fence on this host: %v", err)
	}
	t.Cleanup(f.Close)
	probe, err := f.Command([]string{"/usr/bin/true"}, dir)
	if err == nil {
		_, err = runFenced(context.Background(), probe, nil)
	}
	if err != nil {
		t.Skipf("the command fence does not start on this host: %v", err)
	}
	return f
}

// The tests run with no network, cannot read the home folder, and run as an argv: a test that
// reaches a listener on this host, or reads the home folder, fails.
func TestRunTestsInTheRealFenceHasNoNetwork(t *testing.T) {
	goBin, err := exec.LookPath("go")
	if err != nil {
		t.Skip("go is not installed")
	}
	if home, _ := os.UserHomeDir(); within(goBin, home) {
		t.Skip("go is installed in the home folder, which the fence hides")
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			c.Close()
		}
	}()
	home, _ := os.UserHomeDir()
	dir := t.TempDir()
	writeGateFiles(t, dir, map[string]string{
		"go.mod": "module fenced\n\ngo 1.21\n",
		"fenced_test.go": fmt.Sprintf(`package fenced

import (
	"net"
	"os"
	"strings"
	"testing"
	"time"
)

func TestNoNetwork(t *testing.T) {
	if c, err := net.DialTimeout("tcp", %q, 2*time.Second); err == nil {
		c.Close()
		t.Fatal("reached the host's listener")
	}
}

// Only the folders that lead to a toolchain shown again (Go's own module cache) may appear.
func TestNoHome(t *testing.T) {
	if ents, err := os.ReadDir(%q); err == nil {
		for _, e := range ents {
			if !strings.Contains(%q, "|"+e.Name()+"|") {
				t.Fatal("read the home folder: " + e.Name())
			}
		}
	}
}
`, ln.Addr().String(), home, shownTop(home)),
	})
	for _, k := range []string{"GOCACHE", "GOPATH", "GOMODCACHE", "GOFLAGS"} {
		t.Setenv(k, "")
		os.Unsetenv(k)
	}
	t.Setenv("GOTOOLCHAIN", "local")
	f := realTestFence(t, dir)
	// Control: unfenced, the same tests reach the listener and fail, so the fence is what stops it.
	if got := RunTests(context.Background(), dir, &plainFence{}, nil, 5*time.Minute, time.Now); got.Outcome != TestsFailed || !strings.Contains(got.OutputTail, "reached the host's listener") {
		t.Fatalf("control: got %+v\n%s", got, got.OutputTail)
	}
	got := RunTests(context.Background(), dir, f, nil, 5*time.Minute, time.Now)
	if got.Outcome != TestsPassed {
		t.Fatalf("got %+v\n%s", got, got.OutputTail)
	}
	if !strings.Contains(strings.Join(got.Command, " "), "go test ./...") {
		t.Fatalf("command %v", got.Command)
	}
	// And a failing test is a failure with its exit status.
	writeGateFiles(t, dir, map[string]string{"fail_test.go": "package fenced\n\nimport \"testing\"\n\nfunc TestFails(t *testing.T) { t.Fatal(\"no\") }\n"})
	got = RunTests(context.Background(), dir, f, nil, 5*time.Minute, time.Now)
	if got.Outcome != TestsFailed || got.ExitCode == nil || *got.ExitCode == 0 || !strings.Contains(got.OutputTail, "TestFails") {
		t.Fatalf("got %+v", got)
	}
}

// Every card works in a git worktree, and Turborepo keeps one cache for all of a repository's
// worktrees in the main checkout, which the fence cannot write (Dec 11: `turbo run test` failed
// with "Read-only file system" before any test ran). The fence gives it a cache of its own.
func TestTestFenceGivesTurborepoItsOwnCache(t *testing.T) {
	dir := t.TempDir()
	f := realTestFence(t, dir)
	cmd, err := f.Command([]string{"/usr/bin/true"}, dir)
	if err != nil {
		t.Fatal(err)
	}
	var got string
	for _, kv := range cmd.Env {
		if v, ok := strings.CutPrefix(kv, "TURBO_CACHE_DIR="); ok {
			got = v
		}
	}
	home := f.(*testFence).cfg.termHome()
	if got == "" || !within(got, home) {
		t.Fatalf("TURBO_CACHE_DIR = %q, want a folder in the fence's home %q", got, home)
	}
}

// A tool installed in the home folder (the usual place for nvm, mise, rustup or uv) runs in the
// real fence, and the rest of the home folder stays hidden.
func TestRunTestsInTheRealFenceFindsToolsInTheHomeFolder(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	secret := filepath.Join(home, ".ssh", "id")
	if err := os.MkdirAll(filepath.Dir(secret), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(secret, []byte("key"), 0o600); err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(home, ".volta", "tools", "node", "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	// "npm test" reads the secret: the fence must hide it while still running npm.
	script := "#!/bin/sh\nif cat " + secret + " 2>/dev/null; then echo READ-SECRET; exit 3; fi\necho tests-ran\n"
	if err := os.WriteFile(filepath.Join(bin, "npm"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	ws := jsCheckout(t)
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	f, err := newTestFence(ws, &SandboxPolicy{DeniedRead: []string{"~"}}, SandboxPaths{Home: home, Workspace: ws})
	if err != nil {
		t.Skipf("no command fence on this host: %v", err)
	}
	defer f.Close()
	if probe, err := f.Command([]string{"/usr/bin/true"}, ws); err != nil {
		t.Skip(err)
	} else if _, err := runFenced(context.Background(), probe, nil); err != nil {
		t.Skipf("the command fence does not start on this host: %v", err)
	}
	got := RunTests(context.Background(), ws, f, nil, time.Minute, time.Now)
	if got.Outcome != TestsPassed || !strings.Contains(got.OutputTail, "tests-ran") {
		t.Fatalf("got %+v", got)
	}
}

// shownTop is "|a|b|": the names directly in home of the Go toolchain folders the fence shows again.
func shownTop(home string) string {
	out := "|"
	for _, k := range []string{"GOROOT", "GOMODCACHE"} {
		v, err := exec.Command("go", "env", k).Output()
		if err != nil {
			continue
		}
		p := strings.TrimSpace(string(v))
		if rel, err := filepath.Rel(home, p); err == nil && !strings.HasPrefix(rel, "..") {
			out += strings.Split(rel, string(filepath.Separator))[0] + "|"
		}
	}
	return out
}

// A project that pins another pnpm version made pnpm download it before running a test, and the
// fence has no network (Dec 12, macOS: every card's tests "failed" with ENOTFOUND registry.npmjs.org).
func TestTestFenceRunsTheInstalledPnpm(t *testing.T) {
	dir := t.TempDir()
	f := realTestFence(t, dir)
	cmd, err := f.Command([]string{"/usr/bin/true"}, dir)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(cmd.Env, "npm_config_manage_package_manager_versions=false") {
		t.Fatalf("pnpm may still fetch the pinned version: %v", cmd.Env)
	}
	// `pnpm run` does not pass that variable to the pnpm a script starts (turbo's per-package
	// `pnpm run test`; Dec 12-14, macOS), so the fence home's .npmrc says it to every pnpm.
	if !f.(*testFence).cfg.ProcessList {
		t.Fatal("the test fence must let /bin/ps run (a project's tests read process start times with it)")
	}
	home := f.(*testFence).cfg.termHome()
	if !slices.Contains(cmd.Env, "HOME="+home) {
		t.Fatalf("HOME is not the fence home %q: %v", home, cmd.Env)
	}
	rc, err := os.ReadFile(filepath.Join(home, ".npmrc"))
	if err != nil || !strings.Contains(string(rc), "manage-package-manager-versions=false") {
		t.Fatalf("fence home .npmrc = %q (%v), want manage-package-manager-versions=false", rc, err)
	}
}
