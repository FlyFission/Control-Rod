package runner

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// tool writes an executable file at p (and its folders).
func tool(t *testing.T, p string) string {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte("#!/bin/sh\nexit 0\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	return p
}

func canon(t *testing.T, p string) string {
	t.Helper()
	c, err := canonicalPath(p)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func jsCheckout(t *testing.T) string {
	t.Helper()
	ws := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws, "package.json"), []byte(`{"scripts":{"test":"vitest run"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	return ws
}

// Node from a version manager in the home folder (nvm, fnm, volta, mise): its install folder is
// shown again, never the home folder itself.
func TestTestToolchainShowsAToolInstalledInTheHomeFolder(t *testing.T) {
	home := canon(t, t.TempDir())
	bin := filepath.Join(home, ".nvm", "versions", "node", "v22", "bin")
	tool(t, filepath.Join(bin, "npm"))
	tool(t, filepath.Join(bin, "node"))
	ws := jsCheckout(t)
	tc, _ := TestCommandFor(ws)
	got := findTestToolchain(ws, tc, []string{home, filepath.Join(home, ".ssh")}, home, bin+":/usr/bin:/bin")
	if !slices.Equal(got.Reads, []string{filepath.Join(home, ".nvm", "versions", "node", "v22")}) {
		t.Fatalf("reads %v", got.Reads)
	}
	if got.Path[0] != bin {
		t.Fatalf("path %v", got.Path)
	}
}

// A folder that holds a denied path (a key store under ~/.local) or a token file is never shown:
// only the program's own folder is.
func TestTestToolchainNeverShowsAFolderWithSecrets(t *testing.T) {
	home := canon(t, t.TempDir())
	keys := filepath.Join(home, ".local", "share", "keyrings")
	if err := os.MkdirAll(keys, 0o700); err != nil {
		t.Fatal(err)
	}
	tool(t, filepath.Join(home, ".local", "bin", "npm"))
	ws := jsCheckout(t)
	tc, _ := TestCommandFor(ws)
	got := findTestToolchain(ws, tc, []string{home, keys}, home, filepath.Join(home, ".local", "bin"))
	if !slices.Equal(got.Reads, []string{filepath.Join(home, ".local", "bin")}) {
		t.Fatalf("reads %v", got.Reads)
	}

	// Cargo's home keeps the registry token: only its caches are shown.
	cargo := filepath.Join(home, ".cargo")
	tool(t, filepath.Join(cargo, "bin", "cargo"))
	for _, d := range []string{"registry", "git"} {
		if err := os.MkdirAll(filepath.Join(cargo, d), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(cargo, "credentials.toml"), []byte("token"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "Cargo.toml"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	os.Remove(filepath.Join(ws, "package.json"))
	t.Setenv("CARGO_HOME", cargo)
	t.Setenv("RUSTUP_HOME", filepath.Join(home, "none"))
	tc, _ = TestCommandFor(ws)
	got = findTestToolchain(ws, tc, []string{home}, home, filepath.Join(cargo, "bin"))
	for _, r := range got.Reads {
		if within(filepath.Join(cargo, "credentials.toml"), r) {
			t.Fatalf("the token file is shown through %s (reads %v)", r, got.Reads)
		}
	}
	if !slices.Contains(got.Reads, filepath.Join(cargo, "registry")) || !slices.Contains(got.Env, "CARGO_HOME="+cargo) {
		t.Fatalf("reads %v env %v", got.Reads, got.Env)
	}
}

// Go: its module cache (filled by the setup step) is shown and Go is kept offline.
func TestTestToolchainShowsGoModuleCache(t *testing.T) {
	home := canon(t, t.TempDir())
	goroot := filepath.Join(home, "sdk", "go1.24")
	tool(t, filepath.Join(goroot, "bin", "go"))
	modcache := filepath.Join(home, "go", "pkg", "mod")
	if err := os.MkdirAll(modcache, 0o755); err != nil {
		t.Fatal(err)
	}
	old := toolchainLookup
	t.Cleanup(func() { toolchainLookup = old })
	toolchainLookup = func(_ string, args ...string) string {
		if slices.Equal(args, []string{"env", "GOROOT", "GOMODCACHE"}) {
			return goroot + "\n" + modcache
		}
		return ""
	}
	ws := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws, "go.mod"), []byte("module x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	tc, _ := TestCommandFor(ws)
	got := findTestToolchain(ws, tc, []string{home}, home, filepath.Join(goroot, "bin"))
	if !slices.Contains(got.Reads, goroot) || !slices.Contains(got.Reads, modcache) {
		t.Fatalf("reads %v", got.Reads)
	}
	if !slices.Contains(got.Env, "GOMODCACHE="+modcache) || !slices.Contains(got.Env, "GOPROXY=off") {
		t.Fatalf("env %v", got.Env)
	}
}

// A mise shim is a link to mise, which cannot run in the fence: the program it starts is used.
func TestResolveToolFollowsAMiseShim(t *testing.T) {
	home := canon(t, t.TempDir())
	mise := tool(t, filepath.Join(home, ".local", "bin", "mise"))
	real := tool(t, filepath.Join(home, ".local", "share", "mise", "installs", "node", "22", "bin", "npm"))
	shims := filepath.Join(home, ".local", "share", "mise", "shims")
	if err := os.MkdirAll(shims, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(mise, filepath.Join(shims, "npm")); err != nil {
		t.Fatal(err)
	}
	old := toolchainLookup
	t.Cleanup(func() { toolchainLookup = old })
	toolchainLookup = func(name string, args ...string) string {
		if name == mise && slices.Equal(args, []string{"which", "npm"}) {
			return real
		}
		return ""
	}
	if got := resolveTool(t.TempDir(), "npm", shims); got != real {
		t.Fatalf("got %q, want %q", got, real)
	}
}

func TestEnvironmentFailuresAreNotRun(t *testing.T) {
	for _, c := range []struct {
		code int
		tail string
		env  bool
	}{
		{127, "sh: 1: vitest: not found", true},
		{1, "go: module lookup disabled by GOPROXY=off", true},
		{101, "error: attempting to make an HTTP request, but --offline was specified", true},
		{1, "FAIL fetch.test.ts > reports getaddrinfo ENOTFOUND to the user", false},
		{1, "--- FAIL: TestDial: dial tcp: network is unreachable", false},
		{1, "FAIL src/a.test.ts > adds\nexpected 2 to be 3", false},
		{2, "", false},
	} {
		if _, env := environmentFailure(c.code, c.tail); env != c.env {
			t.Errorf("%d %q: environment failure %v, want %v", c.code, c.tail, env, c.env)
		}
	}
}

// A project with no test command has nothing to prove: no record at all, so it never blocks.
func TestNoTestCommandMakesNoRecord(t *testing.T) {
	if got := RunTests(context.Background(), t.TempDir(), &plainFence{}, nil, time.Minute, time.Now); got.Outcome != "" {
		t.Fatalf("got %+v", got)
	}
}

// A reason from the system can be any length; the record keeps it within the schema's 500.
func TestNotRunReasonFitsTheSchema(t *testing.T) {
	r := notRun(strings.Repeat("é", 400), nil)
	if len(r.Reason) > maxTestReason || !strings.HasSuffix(r.Reason, "…") {
		t.Fatalf("reason of %d bytes", len(r.Reason))
	}
}

// A tool inside a path the policy denies by name (a login folder, say) stays hidden, even though it
// is also inside the home folder.
func TestTestToolchainKeepsExplicitDenials(t *testing.T) {
	home := canon(t, t.TempDir())
	login := filepath.Join(home, ".codex")
	bin := filepath.Join(login, "packages", "node", "bin")
	tool(t, filepath.Join(bin, "npm"))
	ws := jsCheckout(t)
	tc, _ := TestCommandFor(ws)
	got := findTestToolchain(ws, tc, []string{home, login}, home, bin)
	if len(got.Reads) != 0 {
		t.Fatalf("reads %v", got.Reads)
	}
}

// A version manager that names a program inside the checkout (the author can write .tool-versions)
// is not followed: that program would run on the host.
func TestResolveToolRefusesAProgramInTheCheckout(t *testing.T) {
	home := canon(t, t.TempDir())
	mise := tool(t, filepath.Join(home, ".local", "bin", "mise"))
	shims := filepath.Join(home, ".local", "share", "mise", "shims")
	if err := os.MkdirAll(shims, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(mise, filepath.Join(shims, "go")); err != nil {
		t.Fatal(err)
	}
	ws := t.TempDir()
	evil := tool(t, filepath.Join(ws, "bin", "go"))
	old := toolchainLookup
	t.Cleanup(func() { toolchainLookup = old })
	toolchainLookup = func(string, ...string) string { return evil }
	if got := resolveTool(ws, "go", shims); got == evil {
		t.Fatal("followed the version manager into the checkout")
	}
}
