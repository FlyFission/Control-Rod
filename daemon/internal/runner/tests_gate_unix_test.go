//go:build unix

package runner

import (
	"context"
	"fmt"
	"net"
	"os"
	"os/exec"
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
	"testing"
	"time"
)

func TestNoNetwork(t *testing.T) {
	if c, err := net.DialTimeout("tcp", %q, 2*time.Second); err == nil {
		c.Close()
		t.Fatal("reached the host's listener")
	}
}

func TestNoHome(t *testing.T) {
	if _, err := os.ReadDir(%q); err == nil {
		if ents, _ := os.ReadDir(%q); len(ents) > 0 {
			t.Fatal("read the home folder")
		}
	}
}
`, ln.Addr().String(), home, home),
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
