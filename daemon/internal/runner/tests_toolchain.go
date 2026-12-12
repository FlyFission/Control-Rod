package runner

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

// The test fence hides the home folder, but most people install their toolchains there: Node from
// nvm, fnm, volta or mise; pnpm through corepack; Go's module cache; rustup and Cargo; uv's Pythons.
// The setup step filled those caches on the host before the author ran. Without them the tests of
// nearly every project "did not run" (a tool in a hidden folder) or "failed" for want of the
// network (a Go module that is only in the hidden cache), and neither says anything about the work.
//
// testToolchain finds the folders the chosen test command needs and that the fence would hide, so
// they can be shown again read-only: the install folder of each program (a bin folder's parent),
// and the package caches the setup step downloads into. A folder is shown only when it holds none
// of the run's denied paths (a login, a key store, the daemon's home), so nothing a credential lives
// in is ever shown; such a folder falls back to the program's own folder, or is left hidden.

// testToolchain is what the fence adds for one checkout's test command.
type testToolchain struct {
	// Reads are folders shown read-only in the fence.
	Reads []string
	// Env points the tools at those folders (GOMODCACHE, CARGO_HOME, RUSTUP_HOME, COREPACK_HOME)
	// and keeps Go offline (GOPROXY=off), so a module missing from the cache says so at once.
	Env []string
	// Path are the folders of the programs found, put first on PATH, so a script's `env node`
	// starts the same Node rather than a version manager's shim.
	Path []string
}

// toolchainLookup runs a tool on the host to ask where it keeps something (`go env`, `mise which`).
// It runs from the home folder, never the checkout, so nothing the author wrote (a .tool-versions, a
// go.mod toolchain line, a mise config) picks what runs on the host; GOTOOLCHAIN=local keeps Go from
// fetching another Go. It is a variable so tests can replace it.
var toolchainLookup = func(name string, args ...string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Dir = "/"
	if h, err := os.UserHomeDir(); err == nil && h != "" {
		cmd.Dir = h
	}
	cmd.Env = append(SetupEnv(os.Environ(), cmd.Dir), "GOTOOLCHAIN=local")
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

// findTestToolchain returns the folders and variables the test command tc needs in checkout dir,
// given the run's denied paths (canonical), the home folder (canonical) and the PATH the fence uses.
// Only what the home folder's own denial hides is shown again: a folder inside any other denied path
// (a login, a key store, the daemon's home, a path the policy names) stays hidden.
func findTestToolchain(dir string, tc TestCommand, denied []string, home, pathList string) testToolchain {
	var t testToolchain
	hidden := func(p string) bool {
		under := false
		for _, d := range denied {
			if within(p, d) {
				if d != home {
					return false
				}
				under = true
			}
		}
		return under
	}
	// holdsDenied: showing p would show a denied path inside it.
	holdsDenied := func(p string) bool {
		return slices.ContainsFunc(denied, func(d string) bool { return d != p && within(d, p) })
	}
	addDir := func(p string) bool {
		c, err := canonicalPath(p)
		if err != nil || !hidden(c) || holdsDenied(c) || holdsSecrets(c) || slices.ContainsFunc(denied, func(d string) bool { return d == c }) {
			return false
		}
		if !slices.ContainsFunc(t.Reads, func(r string) bool { return within(c, r) }) {
			t.Reads = append(t.Reads, c)
		}
		return true
	}
	// A program: its install folder (the parent of a bin folder), else its own folder; both where
	// PATH finds it and where its links lead.
	addProgram := func(p string) {
		if p == "" {
			return
		}
		if d := filepath.Dir(p); !slices.Contains(t.Path, d) {
			t.Path = append(t.Path, d)
		}
		paths := []string{p}
		if real, err := filepath.EvalSymlinks(p); err == nil && real != p {
			paths = append(paths, real)
		}
		for _, q := range paths {
			d := filepath.Dir(q)
			if filepath.Base(d) == "bin" && addDir(filepath.Dir(d)) {
				continue
			}
			addDir(d)
		}
	}
	addCache := func(env, p string) {
		if p == "" {
			return
		}
		if _, err := os.Stat(p); err != nil {
			return
		}
		if addDir(p) && env != "" {
			t.Env = append(t.Env, env+"="+p)
		}
	}
	envOr := func(k, def string) string {
		if v := os.Getenv(k); v != "" {
			return v
		}
		if home == "" {
			return ""
		}
		return filepath.Join(home, def)
	}
	find := func(name string) string { return resolveTool(dir, name, pathList) }

	addProgram(find(tc.Bin))
	switch tc.Bin {
	case "npm", "pnpm", "bun":
		addProgram(find("node"))
		addCache("COREPACK_HOME", envOr("COREPACK_HOME", filepath.Join(".cache", "node", "corepack")))
	case "go":
		if goBin := find("go"); goBin != "" {
			out := toolchainLookup(goBin, "env", "GOROOT", "GOMODCACHE")
			if lines := strings.Split(out, "\n"); len(lines) == 2 {
				addDir(strings.TrimSpace(lines[0]))
				addCache("GOMODCACHE", strings.TrimSpace(lines[1]))
			}
		}
		// Offline: a module that is not in the cache is reported as such, at once.
		t.Env = append(t.Env, "GOPROXY=off")
	case "cargo":
		addCache("RUSTUP_HOME", envOr("RUSTUP_HOME", ".rustup"))
		// Cargo's home holds the registry token (credentials.toml): only its package caches are
		// shown, and Cargo is pointed at the home so it finds them.
		if ch := envOr("CARGO_HOME", ".cargo"); fileExists(ch) {
			shown := false
			for _, sub := range []string{"registry", "git"} {
				if fileExists(filepath.Join(ch, sub)) && addDir(filepath.Join(ch, sub)) {
					shown = true
				}
			}
			if shown {
				t.Env = append(t.Env, "CARGO_HOME="+ch)
			}
		}
	case "uv", "python3":
		addProgram(find("python3"))
		for _, venv := range []string{".venv", "venv"} {
			if py := filepath.Join(dir, venv, "bin", "python"); fileExists(py) {
				addProgram(py)
			}
		}
	}
	return t
}

func fileExists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

// environmentFailure reports whether a non-zero exit is the sandbox's doing rather than the tests':
// a program the test script calls that is not there (status 126 or 127, as a shell reports it), or
// a package manager that reached for the network the fence does not have. Such a run is "not run",
// so it never costs the author a round (risk R-02 of change record machine-gate).
func environmentFailure(exitCode int, tail string) (string, bool) {
	if exitCode == 126 || exitCode == 127 {
		return "a program the tests call could not be found or started in the sandbox (exit status " + strconv.Itoa(exitCode) + ").", true
	}
	// Only a toolchain's own words for a dependency it could not fetch, never general network
	// errors: a test that checks how the code handles `getaddrinfo ENOTFOUND` and fails is a real
	// failure. Go is run with GOPROXY=off and Cargo with --offline, so these are what they print.
	low := strings.ToLower(tail)
	for _, sig := range []string{
		"module lookup disabled by goproxy=off",                           // go
		"can't make http request in the offline mode",                     // cargo
		"attempting to make an http request, but --offline was specified", // cargo
	} {
		if strings.Contains(low, sig) {
			return "the tests needed a package that was not installed, and the sandbox has no internet to fetch it (see the end of the output).", true
		}
	}
	return "", false
}

// resolveTool finds a program by name on pathList, as the tests will run it. A version manager's
// shim (mise, asdf) cannot run in the fence (the manager reads its own hidden settings), so the
// program the shim would start is asked for instead. "" when there is none.
func resolveTool(dir, name, pathList string) string {
	p, err := lookIn(name, pathList)
	if err != nil {
		return ""
	}
	// What a version manager names is used only when it is a program outside the checkout.
	managed := func(w string) string {
		if !filepath.IsAbs(w) || !fileExists(w) {
			return ""
		}
		c, err := canonicalPath(w)
		ws, werr := canonicalPath(dir)
		if err != nil || werr != nil || within(c, ws) {
			return ""
		}
		return w
	}
	if real, err := filepath.EvalSymlinks(p); err == nil {
		switch filepath.Base(real) {
		case "mise", "rtx":
			if filepath.Base(real) != name {
				if w := managed(toolchainLookup(real, "which", name)); w != "" {
					return w
				}
			}
		}
	}
	if strings.Contains(filepath.ToSlash(p), "/.asdf/shims/") {
		if w := managed(toolchainLookup("asdf", "which", name)); w != "" {
			return w
		}
	}
	return p
}

// holdsSecrets reports whether folder p keeps a login or token file at its top level (Cargo's
// credentials.toml, an .npmrc or .netrc, an auth.json). Such a folder is never shown in the fence.
func holdsSecrets(p string) bool {
	list, err := os.ReadDir(p)
	if err != nil {
		return true
	}
	for _, e := range list {
		n := strings.ToLower(e.Name())
		if strings.Contains(n, "credential") || strings.Contains(n, "token") || strings.Contains(n, "secret") ||
			n == ".npmrc" || n == ".netrc" || n == ".pypirc" || n == "auth.json" || n == ".env" {
			return true
		}
	}
	return false
}
