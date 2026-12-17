//go:build unix

package runner

import (
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"
)

// testFence is the command fence Control Rod already uses for the commands an author agent runs
// through its bridge (grok_fence_*.go): Seatbelt on macOS, bubblewrap on Linux. No network at all;
// the run's denied folders (its sandbox policy: the home folder, the logins, the daemon's home)
// hidden; writes only in the checkout and the fence's own home, which is HOME for the tests.
type testFence struct {
	cfg   *grokBridgeConfig
	fence grokFence
	// env points the tools at the folders shown again (tests_toolchain.go).
	env  []string
	path []string
}

// newTestFence builds the fence for the checkout dir under the run's policy p.
func newTestFence(dir string, p *SandboxPolicy, at SandboxPaths) (TestFence, error) {
	if p == nil {
		return nil, errors.New("the run has no sandbox policy")
	}
	ws, err := canonicalPath(dir)
	if err != nil {
		return nil, err
	}
	denied, err := p.DeniedChecked(at)
	if err != nil {
		return nil, err
	}
	var deny []string
	for _, d := range denied {
		c, err := canonicalPath(d)
		if err != nil {
			return nil, err
		}
		if !within(c, ws) {
			deny = append(deny, c)
		}
	}
	slices.Sort(deny)
	deny = slices.Compact(deny)
	var prefixes []string
	for _, tmp := range []string{"/var/tmp", os.TempDir()} {
		c, err := canonicalPath(tmp)
		if err != nil || !safePrefix.MatchString(c) {
			return nil, errors.New("the temporary folder cannot be fenced")
		}
		if !slices.Contains(prefixes, c+"/controlrod-") {
			prefixes = append(prefixes, c+"/controlrod-")
		}
	}
	home, err := os.MkdirTemp("", "controlrod-tests-")
	if err != nil {
		return nil, err
	}
	if home, err = canonicalPath(home); err != nil {
		return nil, err
	}
	cfg := &grokBridgeConfig{Workspace: ws, RunHome: home, Denied: deny, DeniedPrefixes: prefixes, WriteDirs: []string{ws}, Loopback: true, ProcessList: true}
	var tools testToolchain
	if tc, ok := TestCommandFor(ws); ok {
		home, _ := canonicalPath(at.Home)
		tools = findTestToolchain(ws, tc, deny, home, setupPath(os.Getenv("PATH"), ws))
		cfg.ReadDirs = tools.Reads
	}
	if err := os.MkdirAll(filepath.Join(cfg.termHome(), "tmp"), 0o700); err != nil {
		os.RemoveAll(home)
		return nil, err
	}
	// pnpm 9.7+ downloads the version a project's packageManager field pins when the installed one
	// differs, and the fence has no network. The environment variable below stops only the first
	// pnpm: `pnpm run` does not pass it to the pnpm a script starts (turbo's per-package
	// `pnpm run test`), and every card's tests failed before any ran (Dec 12, macOS). The fence home's
	// own .npmrc is read by every pnpm in the run.
	if err := os.WriteFile(filepath.Join(cfg.termHome(), ".npmrc"), []byte("manage-package-manager-versions=false\n"), 0o600); err != nil {
		os.RemoveAll(home)
		return nil, err
	}
	f, err := platformGrokFence(cfg)
	if err != nil {
		os.RemoveAll(home)
		return nil, err
	}
	return &testFence{cfg: cfg, fence: f, env: tools.Env, path: tools.Path}, nil
}

func (f *testFence) Command(argv []string, dir string) (*exec.Cmd, error) {
	cmd := f.fence.Command(f.cfg, argv, dir)
	cmd.Dir = dir
	// The setup step's allowlist (no credential reaches it), less proxies and loader variables, then
	// the fence's own home and temporary folder; CI and NO_COLOR keep test tools quiet and plain.
	env := cleanEnv(SetupEnv(os.Environ(), dir))
	// Turborepo shares one cache between a repository's worktrees and puts it in the main checkout,
	// which the fence cannot write (every card works in a worktree), so it gets its own in the fence.
	cmd.Env = append(env, "HOME="+f.cfg.termHome(), "TMPDIR="+filepath.Join(f.cfg.termHome(), "tmp")+"/",
		"TURBO_CACHE_DIR="+filepath.Join(f.cfg.termHome(), "turbo-cache"),
		// The installed pnpm runs the scripts, not the pinned one (see the fence home's .npmrc).
		"npm_config_manage_package_manager_versions=false",
		"CI=1", "NO_COLOR=1", "FORCE_COLOR=0")
	cmd.Env = append(cmd.Env, f.env...)
	if len(f.path) > 0 {
		for i, kv := range cmd.Env {
			if v, ok := strings.CutPrefix(kv, "PATH="); ok {
				cmd.Env[i] = "PATH=" + strings.Join(append(slices.Clone(f.path), v), string(os.PathListSeparator))
			}
		}
	}
	return cmd, nil
}

func (f *testFence) Hides(path string) bool {
	c, err := canonicalPath(path)
	if err != nil {
		return true
	}
	return slices.ContainsFunc(f.cfg.Denied, func(d string) bool { return within(c, d) }) && !within(c, f.cfg.Workspace) &&
		!slices.ContainsFunc(f.cfg.ReadDirs, func(r string) bool { return within(c, r) })
}

func (f *testFence) Close() { os.RemoveAll(f.cfg.RunHome) }

// runFenced runs cmd in its own process group, with its output to out, until it exits or ctx ends;
// then the group, and anything that left it (strays_unix.go), is killed. exitCode is -1 when the
// command did not exit by itself.
func runFenced(ctx context.Context, cmd *exec.Cmd, out io.Writer) (int, error) {
	if out == nil {
		out = io.Discard
	}
	cmd.Stdin = nil
	cmd.Stdout, cmd.Stderr = out, out
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.WaitDelay = 5 * time.Second
	if err := cmd.Start(); err != nil {
		return -1, err
	}
	pid := cmd.Process.Pid
	left := newStrays(pid, pid)
	done := make(chan struct{})
	followed := make(chan struct{})
	go func() { left.follow(time.Second, done); close(followed) }()
	waited := make(chan error, 1)
	go func() { waited <- cmd.Wait() }()
	var err error
	select {
	case err = <-waited:
	case <-ctx.Done():
		_ = syscall.Kill(-pid, syscall.SIGKILL)
		err = <-waited
		err = errors.Join(ctx.Err(), err)
	}
	_ = syscall.Kill(-pid, syscall.SIGKILL)
	close(done)
	<-followed
	left.end()
	if ctx.Err() != nil {
		return -1, err
	}
	if cmd.ProcessState != nil && cmd.ProcessState.Exited() {
		return cmd.ProcessState.ExitCode(), err
	}
	return -1, err
}
