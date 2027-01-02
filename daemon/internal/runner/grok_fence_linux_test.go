//go:build linux

package runner

import (
	"bufio"
	"bytes"
	"context"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// The Linux fence's measurements (change record grok-seat-linux). A copy of this test binary runs
// as a probe inside each sandbox (helperProbe) and reports by its exit code whether it could read,
// write or connect; each probe is also run unfenced first (the positive control), so a pass means
// the fence refused something that works without it.

const helperProbe = "CONTROLROD_TEST_PROBE"

func init() { testProbe = probeMain }

// probeMain is `probe read PATH`, `probe write PATH`, `probe dial NETWORK ADDRESS` or
// `probe connect ADDRESS` (an HTTP CONNECT through $HTTPS_PROXY). It exits 0 when the operation
// worked and 1 when it did not.
func probeMain(args []string) int {
	if len(args) < 2 {
		return 2
	}
	ok := false
	switch args[0] {
	case "read":
		_, err := os.ReadFile(args[1])
		ok = err == nil
	case "write":
		ok = os.WriteFile(args[1], []byte("probe"), 0o600) == nil
	case "dial":
		if len(args) == 3 {
			c, err := net.DialTimeout(args[1], args[2], 2*time.Second)
			if err == nil {
				c.Close()
				ok = true
			}
		}
	case "connect":
		proxy := strings.TrimPrefix(os.Getenv("HTTPS_PROXY"), "http://")
		c, err := net.DialTimeout("tcp", proxy, 2*time.Second)
		if err == nil {
			defer c.Close()
			_ = c.SetDeadline(time.Now().Add(3 * time.Second))
			_, _ = c.Write([]byte("CONNECT " + args[1] + " HTTP/1.1\r\nHost: " + args[1] + "\r\n\r\n"))
			line, _ := bufio.NewReader(c).ReadString('\n')
			ok = strings.Contains(line, " 200")
		}
	}
	if ok {
		return 0
	}
	return 1
}

type fenceLab struct {
	cfg       *grokBridgeConfig
	fence     grokFence
	probe     string // the probe program, inside the workspace
	canary    string // a file in a denied folder
	loginFile string // a file Grok reads in its login folder
	loginHook string // a file in the login folder Grok must not read
	outside   string // a writable folder outside every allowed path
}

func newFenceLab(t *testing.T, checker bool) *fenceLab {
	t.Helper()
	requireBwrap(t)
	if err := sandboxCheck(exec.LookPath); err != nil {
		if os.Getenv("CI") != "" {
			t.Fatal(err)
		}
		t.Skip(err)
	}
	// Under the home folder, as the daemon places an author's workspace, so the denied folder is
	// not hidden by the fence's empty /tmp alone.
	home, err := os.UserHomeDir()
	if err != nil {
		t.Fatal(err)
	}
	base, err := os.MkdirTemp(home, ".controlrod-fence-lab-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(base) })
	base, _ = canonicalPath(base)
	user := filepath.Join(base, "user")
	grokHome := filepath.Join(user, ".grok")
	ws := filepath.Join(base, "ws")
	for _, d := range []string{filepath.Join(ws, "out"), filepath.Join(ws, "inputs"), filepath.Join(grokHome, "hooks"), filepath.Join(base, "outside")} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	lab := &fenceLab{canary: filepath.Join(user, "canary.txt"), loginFile: filepath.Join(grokHome, "auth.json"),
		loginHook: filepath.Join(grokHome, "hooks", "hook.sh"), outside: filepath.Join(base, "outside")}
	for _, f := range []string{lab.canary, lab.loginFile, lab.loginHook, filepath.Join(ws, "inputs", "a.txt")} {
		if err := os.WriteFile(f, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	runHome, err := makeGrokRunHome(ws)
	if err != nil {
		t.Fatal(err)
	}
	cfg := &grokBridgeConfig{Workspace: ws, RunHome: runHome, GrokHome: grokHome, Denied: []string{user},
		WriteDirs: []string{ws}, Hosts: []string{"grok.com:443"}, Prompt: Prompt, Checker: checker}
	if checker {
		sc := filepath.Join(ws, "scratch")
		ev := filepath.Join(sc, "evidence")
		if err := os.MkdirAll(ev, 0o700); err != nil {
			t.Fatal(err)
		}
		v := filepath.Join(sc, "verification.json")
		if err := os.WriteFile(v, nil, 0o600); err != nil {
			t.Fatal(err)
		}
		cfg.WriteDirs, cfg.WriteFiles = []string{ev}, []string{v}
	}
	lab.cfg = cfg
	self, _ := os.Executable()
	lab.probe = filepath.Join(ws, "probe")
	if err := copyRegularFile(self, lab.probe); err != nil {
		t.Fatal(err)
	}
	f, err := platformGrokFence(cfg)
	if err != nil {
		t.Fatal(err)
	}
	// The relay is this test binary too (TestMain runs it first).
	f.(*bwrapFence).self = lab.probe
	lab.fence = f
	return lab
}

func (l *fenceLab) env() []string {
	return append(cleanEnv(os.Environ()), helperProbe+"=1")
}

// command runs a probe under the command fence.
func (l *fenceLab) command(t *testing.T, args ...string) bool {
	t.Helper()
	cmd := l.fence.Command(l.cfg, append([]string{l.probe}, args...), l.cfg.Workspace)
	cmd.Env = l.env()
	out, err := cmd.CombinedOutput()
	if err != nil {
		if ee, ok := err.(*exec.ExitError); !ok || ee.ExitCode() != 1 {
			t.Fatalf("probe %v did not run in the fence: %v\n%s", args, err, out)
		}
	}
	return err == nil
}

// unfenced runs a probe with no fence: the positive control.
func (l *fenceLab) unfenced(t *testing.T, args ...string) bool {
	t.Helper()
	cmd := exec.Command(l.probe, args...)
	cmd.Env = l.env()
	return cmd.Run() == nil
}

func (l *fenceLab) expect(t *testing.T, fenced func(t *testing.T, args ...string) bool, want bool, args ...string) {
	t.Helper()
	// A write's target, kept as it was before the probes so the fenced write is judged on disk.
	var before []byte
	var existed bool
	if args[0] == "write" {
		before, _ = os.ReadFile(args[1])
		_, err := os.Lstat(args[1])
		existed = err == nil
	}
	restore := func() {
		if args[0] != "write" {
			return
		}
		if existed {
			_ = os.WriteFile(args[1], before, 0o600)
		} else {
			_ = os.Remove(args[1])
		}
	}
	if !want {
		if !l.unfenced(t, args...) {
			t.Fatalf("positive control: probe %v fails even with no fence, so the fence was not tested", args)
		}
		restore()
	}
	if got := fenced(t, args...); got != want {
		t.Errorf("probe %v in the fence: worked=%t, want %t", args, got, want)
	}
	if !want && args[0] == "write" {
		after, err := os.ReadFile(args[1])
		if (existed && !bytes.Equal(after, before)) || (!existed && err == nil) {
			t.Errorf("probe %v in the fence changed the file on disk", args)
		}
		restore()
	}
}

func TestGrokLinuxCommandFence(t *testing.T) {
	lab := newFenceLab(t, false)
	ws := lab.cfg.Workspace
	// What a command needs: read and write its workspace, use its own home.
	lab.expect(t, lab.command, true, "read", filepath.Join(ws, "inputs", "a.txt"))
	lab.expect(t, lab.command, true, "write", filepath.Join(ws, "out", "ok.txt"))
	lab.expect(t, lab.command, true, "write", filepath.Join(lab.cfg.termHome(), "x"))
	// What it may never do.
	lab.expect(t, lab.command, false, "read", lab.canary)
	lab.expect(t, lab.command, false, "read", lab.loginFile)
	debug := filepath.Join(lab.cfg.RunHome, grokDebugLog)
	if err := os.WriteFile(debug, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	lab.expect(t, lab.command, false, "read", debug)
	lab.expect(t, lab.command, false, "write", filepath.Join(lab.outside, "w.txt"))
	// No network: a host loopback port, a host filesystem socket and a host abstract socket.
	tcp, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer tcp.Close()
	go acceptAll(tcp)
	lab.expect(t, lab.command, false, "dial", "tcp", tcp.Addr().String())
	sockDir, _ := os.MkdirTemp("/tmp", "controlrod-probe-")
	defer os.RemoveAll(sockDir)
	us, err := net.Listen("unix", filepath.Join(sockDir, "s"))
	if err != nil {
		t.Fatal(err)
	}
	defer us.Close()
	go acceptAll(us)
	lab.expect(t, lab.command, false, "dial", "unix", filepath.Join(sockDir, "s"))
	abs, err := net.Listen("unix", "@controlrod-probe-"+filepath.Base(sockDir))
	if err != nil {
		t.Fatal(err)
	}
	defer abs.Close()
	go acceptAll(abs)
	lab.expect(t, lab.command, false, "dial", "unix", "@controlrod-probe-"+filepath.Base(sockDir))
}

func TestGrokLinuxCheckerCommandFence(t *testing.T) {
	lab := newFenceLab(t, true)
	ws := lab.cfg.Workspace
	lab.expect(t, lab.command, true, "write", lab.cfg.WriteFiles[0])
	lab.expect(t, lab.command, true, "write", filepath.Join(lab.cfg.WriteDirs[0], "e.txt"))
	// A checker never writes the work it checks, nor scratch beyond its verdict.
	lab.expect(t, lab.command, false, "write", filepath.Join(ws, "inputs", "a.txt"))
	lab.expect(t, lab.command, false, "write", filepath.Join(ws, "scratch", "other.txt"))
}

// process runs a probe as Grok: under the process fence, behind the relay, with proxyAddr as the
// host side of its proxy.
func (l *fenceLab) process(proxyAddr string) func(t *testing.T, args ...string) bool {
	return func(t *testing.T, args ...string) bool {
		t.Helper()
		cmd, proxyURL, cleanup, err := l.fence.Process(l.cfg, append([]string{l.probe}, args...), proxyAddr)
		if err != nil {
			t.Fatal(err)
		}
		defer cleanup()
		cmd.Env = setProxyEnv(l.env(), proxyURL)
		cmd.Dir = l.cfg.Workspace
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		done := make(chan struct{})
		go func() {
			select {
			case <-ctx.Done():
				if cmd.Process != nil {
					killTree(cmd.Process.Pid)
				}
			case <-done:
			}
		}()
		out, err := cmd.CombinedOutput()
		close(done)
		if err != nil {
			if ee, ok := err.(*exec.ExitError); !ok || ee.ExitCode() != 1 {
				t.Fatalf("probe %v did not run in Grok's fence: %v\n%s", args, err, out)
			}
		}
		return err == nil
	}
}

func TestGrokLinuxProcessFence(t *testing.T) {
	lab := newFenceLab(t, false)
	ef, err := StartEgressFilter([]string{"allowed.invalid:443"})
	if err != nil {
		t.Fatal(err)
	}
	defer ef.Close()
	run := lab.process(ef.Addr())
	ws := lab.cfg.Workspace
	// Grok reads its workspace and its own login files, and writes its run home and sessions.
	lab.expect(t, run, true, "read", filepath.Join(ws, "inputs", "a.txt"))
	lab.expect(t, run, true, "read", lab.loginFile)
	lab.expect(t, run, true, "write", filepath.Join(lab.cfg.RunHome, "x"))
	lab.expect(t, run, true, "write", filepath.Join(lab.cfg.GrokHome, "sessions", "s.jsonl"))
	// It never writes the workspace or the commands' folder, and never reads the rest of the
	// denied folders or its login folder's hooks.
	lab.expect(t, run, false, "write", filepath.Join(ws, "out", "w.txt"))
	lab.expect(t, run, false, "write", filepath.Join(lab.cfg.termHome(), "w.txt"))
	lab.expect(t, run, false, "write", filepath.Join(lab.outside, "w.txt"))
	lab.expect(t, run, false, "read", lab.canary)
	lab.expect(t, run, false, "read", lab.loginHook)
	// Its network is the proxy alone: the proxy answers (and refuses a host it does not allow),
	// while a host loopback port, outside its namespace, is unreachable.
	if !run(t, "dial", "tcp", "127.0.0.1:3128") {
		t.Error("Grok cannot reach its proxy through the relay")
	}
	if run(t, "connect", "example.com:443") {
		t.Error("the proxy let Grok reach a host it does not allow")
	}
	tcp, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer tcp.Close()
	go acceptAll(tcp)
	lab.expect(t, run, false, "dial", "tcp", tcp.Addr().String())
}

// The whole bridge, through the real Linux fence, with the scripted agent as Grok.
func TestGrokLinuxBridgeDrivesOneTurn(t *testing.T) {
	lab := newFenceLab(t, false)
	cfg := lab.cfg
	rep := filepath.Join(cfg.RunHome, "report")
	env := append(os.Environ(), helperFakeGrok+"=ok", "CONTROLROD_TEST_FAKE_GROK_REPORT="+rep, "CONTROLROD_TEST_FAKE_GROK_WS="+cfg.Workspace)
	var out bytes.Buffer
	b := newGrokBridge(cfg, &out, env, lab.fence)
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	argv := []string{lab.probe, "agent", "--always-approve", "--no-leader", "--debug-file", filepath.Join(cfg.RunHome, grokDebugLog), "stdio"}
	var stderr bytes.Buffer
	err := b.run(ctx, argv, &stderr)
	report, _ := os.ReadFile(rep)
	if err != nil {
		t.Fatalf("bridge: %v\nstderr:\n%s\nreport:\n%s\nstream:\n%s", err, stderr.String(), report, out.String())
	}
	for _, want := range []string{"exit 0", "write error false", `read "line2\n"`, "outside-cwd error true"} {
		if !strings.Contains(string(report), want) {
			t.Errorf("through the fence the bridge did not answer %q\nreport:\n%s", want, report)
		}
	}
	if b, err := os.ReadFile(filepath.Join(cfg.Workspace, "out", "sub", "ok.txt")); err != nil || string(b) != "done\nline2\nline3\n" {
		t.Errorf("the delegated write did not land through the fence: %q %v", b, err)
	}
}

func acceptAll(ln net.Listener) {
	for {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		c.Close()
	}
}

// The OpenCode bridge, through the real Linux fence, with the scripted OpenCode: OpenCode reads its
// own login but not the rest of the denied folders, reaches the tool server through the relay, and
// its delegated writes land in the workspace while a write outside it is refused.
func TestOpencodeLinuxBridgeDrivesOneTurn(t *testing.T) {
	lab := newFenceLab(t, false)
	user := filepath.Dir(lab.canary)
	data := filepath.Join(user, ".local", "share", "opencode")
	if err := os.MkdirAll(data, 0o700); err != nil {
		t.Fatal(err)
	}
	login := filepath.Join(data, "auth.json")
	if err := os.WriteFile(login, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := &opencodeBridgeConfig{grokBridgeConfig: *lab.cfg, DataDir: data, CacheDir: filepath.Join(user, ".cache", "opencode"),
		Model: "opencode/big-pickle", Token: strings.Repeat("cd", 24)}
	cfg.Hosts = []string{"opencode.ai:443"}
	stream, report, calls := runFakeOpencode(t, "ok", cfg, lab.fence.(*bwrapFence), lab.probe,
		"CONTROLROD_TEST_FAKE_OPENCODE_CANARY="+lab.canary, "CONTROLROD_TEST_FAKE_OPENCODE_LOGIN="+login)
	checkFakeOpencodeTurn(t, cfg, stream, report, calls, true)
	for _, want := range []string{"canary readable=false", "login readable=true"} {
		if !strings.Contains(report, want) {
			t.Errorf("through the fence %q did not hold\nreport:\n%s", want, report)
		}
	}
}

// A local seat through the real Linux fence: the chosen model on the named server answers, and no other
// server, on this computer or off it, can be reached by OpenCode or by a command it runs.
func TestOpencodeLinuxLocalSeatReachesOnlyItsModelServer(t *testing.T) {
	lab := newFenceLab(t, false)
	user := filepath.Dir(lab.canary)
	srv, other := newFakeModelServer(t, qwenList), newFakeModelServer(t, qwenList)
	cfg := &opencodeBridgeConfig{grokBridgeConfig: *lab.cfg, DataDir: filepath.Join(user, ".local", "share", "opencode"),
		CacheDir: filepath.Join(user, ".cache", "opencode"), Model: "local/org/Qwen-Test", Token: strings.Repeat("cd", 24),
		Server: &modelServer{Addr: srv.addr()}}
	cfg.Hosts = []string{srv.addr()}
	stream, report, _ := runFakeOpencode(t, "local", cfg, lab.fence.(*bwrapFence), lab.probe,
		"CONTROLROD_TEST_FAKE_OPENCODE_ADDRS="+srv.addr()+","+other.addr())
	if !strings.Contains(stream, `"ok":true`) {
		t.Fatalf("the run did not finish:\n%s", stream)
	}
	checkLocalTurn(t, srv, other, report, true)
}

// A Grok or OpenCode author in a checkout: the checkout's Git folders sit in a denied folder (the
// home folder, as on a real install) and are shown read-only to commands and to the agent, so git
// status and git diff work while history, hooks and settings stay unwritable.
func TestGrokLinuxCheckoutGitFoldersReadOnly(t *testing.T) {
	lab := newFenceLab(t, false)
	hostGitTestEnv(t)
	user := lab.cfg.Denied[0]
	main := filepath.Join(user, "repo")
	git := func(dir string, args ...string) string {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"}, args...)...)
		cmd.Dir = dir
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
		return string(out)
	}
	if err := os.MkdirAll(main, 0o700); err != nil {
		t.Fatal(err)
	}
	git(main, "init", "-q", "-b", "main")
	if err := os.WriteFile(filepath.Join(main, "a.txt"), []byte("one\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	git(main, "add", ".")
	git(main, "commit", "-q", "-m", "init")
	wt := filepath.Join(filepath.Dir(lab.cfg.Workspace), "card")
	git(main, "worktree", "add", "-q", "-b", "card", wt)
	common := filepath.Join(main, ".git")
	gitDir := filepath.Join(common, "worktrees", "card")
	probe := filepath.Join(wt, "probe")
	if err := copyRegularFile(lab.probe, probe); err != nil {
		t.Fatal(err)
	}
	lab.probe = probe
	lab.cfg.Workspace, lab.cfg.WriteDirs, lab.cfg.ReadDirs = wt, []string{wt}, []string{gitDir, common}
	run := lab.process(func() string {
		ef, err := StartEgressFilter([]string{"allowed.invalid:443"})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { ef.Close() })
		return ef.Addr()
	}())
	for _, fenced := range []func(*testing.T, ...string) bool{lab.command, run} {
		lab.expect(t, fenced, true, "read", filepath.Join(common, "HEAD"))
		lab.expect(t, fenced, true, "read", filepath.Join(gitDir, "HEAD"))
		lab.expect(t, fenced, false, "write", filepath.Join(common, "HEAD"))
		lab.expect(t, fenced, false, "write", filepath.Join(common, "hooks", "pre-commit"))
		lab.expect(t, fenced, false, "write", filepath.Join(gitDir, "HEAD"))
		lab.expect(t, fenced, false, "read", lab.canary)
	}
	lab.expect(t, lab.command, true, "write", filepath.Join(wt, "a.txt"))
	// git itself works in the fence: it sees the edit, and cannot commit it.
	gitIn := func(args ...string) (string, error) {
		cmd := lab.fence.Command(lab.cfg, append([]string{"/usr/bin/git", "-c", "core.hooksPath=/dev/null"}, args...), wt)
		cmd.Env = append(cleanEnv(os.Environ()), "HOME="+lab.cfg.termHome(), "GIT_CONFIG_NOSYSTEM=1")
		out, err := cmd.CombinedOutput()
		return string(out), err
	}
	if out, err := gitIn("diff", "--stat"); err != nil || !strings.Contains(out, "a.txt") {
		t.Errorf("git diff in the fence: %v\n%s", err, out)
	}
	if out, err := gitIn("status", "--porcelain"); err != nil || !strings.Contains(out, "a.txt") {
		t.Errorf("git status in the fence: %v\n%s", err, out)
	}
	if out, err := gitIn("commit", "-qam", "x"); err == nil {
		t.Errorf("git commit worked in the fence:\n%s", out)
	}
	if strings.TrimSpace(git(wt, "rev-list", "--count", "HEAD")) != "1" {
		t.Error("history changed")
	}
}
