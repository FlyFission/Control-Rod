//go:build unix

package runner

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/flyfission/control-rod/daemon/internal/digest"
)

// Tests run on hosts that are not the qualified platform (CI runs native Linux): the platform gate
// is exercised by its own test, and is otherwise out of the way.
func init() {
	platformCheck = func() error { return nil }
	sandboxCheck = func(func(string) (string, error)) error { return nil }
}

// testPolicy is the control plane's no-network policy shape (services/api/src/sandbox.ts).
func testPolicy() *SandboxPolicy {
	return &SandboxPolicy{ID: "sbp_none-test", Version: 3, OrgID: "org_test", Driver: DriverNativeCLI,
		DeniedRead:    []string{"~", "~/.claude", "~/.codex", "~/.ssh", "~/.controlrod", "/mnt"},
		WritableRoots: []string{"workspace"}, AllowedHosts: []string{},
		EnabledTools:    []string{"command", "read", "edit", "write", "search"},
		MandatoryClaims: []string{"agent actions have no network"}}
}

func testPaths(ws *Workspace) SandboxPaths {
	return SandboxPaths{Home: "/home/u", DaemonHome: "/home/u/.controlrod", Workspace: ws.Dir}
}

// policyJob is a job carrying p as the control plane sends it, with matching digests.
func policyJob(t *testing.T, p *SandboxPolicy) Job {
	t.Helper()
	raw, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	sum, err := digest.CanonicalSHA256(raw)
	if err != nil {
		t.Fatal(err)
	}
	d := Digest{Algorithm: "sha256", Value: sum}
	run := testRun("run-p", "author")
	run.SandboxPolicy = &PolicyRef{ID: p.ID, Version: p.Version, Digest: d}
	return Job{Run: run, SandboxPolicyRaw: raw, SandboxPolicyDigest: &d}
}

func TestVerifyPolicyAcceptsOnlyThePolicyTheRunCites(t *testing.T) {
	job := policyJob(t, testPolicy())
	got, err := VerifyPolicy(job)
	if err != nil || got.ID != "sbp_none-test" || got.Version != 3 {
		t.Fatalf("verify: %+v %v", got, err)
	}
	// No policy at all: refused, never an unsandboxed start.
	if _, err := VerifyPolicy(Job{Run: testRun("r", "author")}); !errors.Is(err, ErrNoPolicy) {
		t.Fatalf("missing policy: %v", err)
	}
	// One byte changed after the control plane digested it.
	tampered := job
	tampered.SandboxPolicyRaw = []byte(strings.Replace(string(job.SandboxPolicyRaw), `"/mnt"`, `"/mnx"`, 1))
	if _, err := VerifyPolicy(tampered); err == nil || !strings.Contains(err.Error(), "does not match") {
		t.Fatalf("tampered policy: %v", err)
	}
	// The run cites another version.
	other := policyJob(t, testPolicy())
	other.Run.SandboxPolicy.Version = 2
	if _, err := VerifyPolicy(other); err == nil {
		t.Fatal("a policy the run does not cite was accepted")
	}
	// A driver this daemon does not run, and a policy that denies nothing.
	for _, edit := range []func(*SandboxPolicy){func(p *SandboxPolicy) { p.Driver = "oci" }, func(p *SandboxPolicy) { p.DeniedRead = []string{} }} {
		p := testPolicy()
		edit(p)
		if _, err := VerifyPolicy(policyJob(t, p)); err == nil {
			t.Fatalf("accepted %+v", p)
		}
	}
}

func TestDeniedExpandsHomeAndAlwaysAddsTheDaemonHome(t *testing.T) {
	p := testPolicy()
	got := p.Denied(SandboxPaths{Home: "/home/u", DaemonHome: "/srv/cr", Workspace: "/srv/cr/work/r1"})
	want := []string{"/home/u", "/home/u/.claude", "/home/u/.codex", "/home/u/.ssh", "/home/u/.controlrod", "/mnt", "/srv/cr"}
	if !slices.Equal(got, want) {
		t.Fatalf("denied\n got %q\nwant %q", got, want)
	}
}

func TestClaudeSettingsConfineReadsAndKeepTheWorkspaceOpen(t *testing.T) {
	ws := &Workspace{Dir: "/home/u/.controlrod/work/WP-1/r0/author-1-r1"}
	p := testPolicy()
	p.AllowedHosts = []string{"docs.example.org"}
	var s struct {
		Sandbox struct {
			Enabled, FailIfUnavailable, AllowUnsandboxedCommands, AutoAllowBashIfSandboxed bool
			Filesystem                                                                     struct{ DenyRead []string }
			Network                                                                        struct{ AllowedDomains []string }
		}
		Permissions struct {
			DefaultMode                         string
			BlockReadsOutsideWorkingDirectories bool
			Deny                                []string
		}
	}
	if err := json.Unmarshal([]byte(ClaudeSettings(p, testPaths(ws), "")), &s); err != nil {
		t.Fatal(err)
	}
	if !s.Sandbox.Enabled || !s.Sandbox.FailIfUnavailable || s.Sandbox.AllowUnsandboxedCommands || s.Sandbox.AutoAllowBashIfSandboxed {
		t.Errorf("sandbox switches %+v", s.Sandbox)
	}
	if !s.Permissions.BlockReadsOutsideWorkingDirectories || s.Permissions.DefaultMode != "acceptEdits" {
		t.Errorf("permissions %+v", s.Permissions)
	}
	// Denials containing the workspace (home, the daemon home) would close the workspace too:
	// they are left to blockReadsOutsideWorkingDirectories. Every other denial is named twice.
	if slices.Contains(s.Sandbox.Filesystem.DenyRead, "/home/u") || slices.Contains(s.Sandbox.Filesystem.DenyRead, "/home/u/.controlrod") {
		t.Errorf("a denial closes the workspace: %q", s.Sandbox.Filesystem.DenyRead)
	}
	for _, d := range []string{"/home/u/.claude", "/home/u/.codex", "/home/u/.ssh", "/mnt"} {
		if !slices.Contains(s.Sandbox.Filesystem.DenyRead, d) || !slices.Contains(s.Permissions.Deny, "Read(/"+d+"/**)") || !slices.Contains(s.Permissions.Deny, "Edit(/"+d+"/**)") {
			t.Errorf("%s not denied: %q %q", d, s.Sandbox.Filesystem.DenyRead, s.Permissions.Deny)
		}
	}
	if !slices.Equal(s.Sandbox.Network.AllowedDomains, []string{"docs.example.org"}) {
		t.Errorf("network %q", s.Sandbox.Network.AllowedDomains)
	}
	// No hooks unless the run records permission requests.
	if strings.Contains(ClaudeSettings(testPolicy(), testPaths(ws), ""), "hooks") {
		t.Error("hooks without a hook file")
	}
}

func TestCodexProfileDeniesTheOutermostPathsAndSwitchesOffUnqualifiedFeatures(t *testing.T) {
	home := realTempDir(t)
	for _, d := range []string{".claude", ".ssh", ".controlrod/work/WP-1/r0/author-1-r1"} {
		if err := os.MkdirAll(filepath.Join(home, d), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	ws := &Workspace{Dir: filepath.Join(home, ".controlrod/work/WP-1/r0/author-1-r1")}
	other := realTempDir(t) // a daemon home outside the home folder is denied on its own
	args, err := CodexPolicyArgs(testPolicy(), SandboxPaths{Home: home, DaemonHome: other, Workspace: ws.Dir})
	if err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(args, " ")
	// The home folder is denied whole (Codex keeps the workspace inside it usable), and so is a
	// daemon home elsewhere; a denial inside a denied folder is dropped, since bubblewrap cannot
	// mount it and it adds nothing.
	for _, d := range []string{`"` + home + `"="deny"`, `"` + other + `"="deny"`, `":slash_tmp"="read"`, `":tmpdir"="read"`} {
		if !strings.Contains(joined, d) {
			t.Errorf("profile lacks %s: %s", d, joined)
		}
	}
	if strings.Contains(joined, `.claude"="deny"`) || strings.Contains(joined, `.ssh"="deny"`) {
		t.Errorf("nested denials passed: %s", joined)
	}
	for _, f := range CodexDisabledFeatures {
		if !strings.Contains(joined, "--disable "+f) {
			t.Errorf("feature %s left on", f)
		}
	}
	for _, f := range CodexDisabledFeatures {
		if slices.Contains(CodexSafeFeatures, f) {
			t.Errorf("%s is both safe and switched off", f)
		}
	}
}

func TestAgentEnvKeepsOnlyTheAllowlist(t *testing.T) {
	got := AgentEnv([]string{"HOME=/home/u", "PATH=/usr/bin:/mnt/c/Windows/System32:/mnt:/home/u/.local/bin", "LANG=C.UTF-8", "LC_ALL=C",
		"ANTHROPIC_API_KEY=sk", "OPENAI_API_KEY=sk", "AWS_SECRET_ACCESS_KEY=x", "GH_TOKEN=x", "SSH_AUTH_SOCK=/run/ssh", "DBUS_SESSION_BUS_ADDRESS=x",
		"XDG_RUNTIME_DIR=/run/user/1000", "HTTPS_PROXY=http://p", "CONTROLROD_DAEMON_TOKEN=t", "DOCKER_HOST=unix:///x", "CODEX_HOME=/home/u/.codex"})
	want := []string{"HOME=/home/u", "PATH=/usr/bin:/home/u/.local/bin", "LANG=C.UTF-8", "LC_ALL=C", "CODEX_HOME=/home/u/.codex"}
	if !slices.Equal(got, want) {
		t.Fatalf("env\n got %q\nwant %q", got, want)
	}
}

func preflightRunner(answers map[string]int) CommandRunner {
	return func(_ context.Context, name string, args ...string) (string, int, error) {
		code, ok := answers[name+" "+strings.Join(args, " ")]
		if !ok {
			return "", 1, nil
		}
		return "", code, nil
	}
}

func found(string) (string, error) { return "/usr/bin/x", nil }

func TestPreflightRefusesWithTheFixAndNeverFallsBack(t *testing.T) {
	ctx := context.Background()
	signedIn := preflightRunner(map[string]int{"claude auth status": 0, "codex login status": 0})
	safe := func(context.Context, []string) (string, error) {
		return "shell_tool stable true\nhooks stable false\nsteer removed true\ninstant_interrupt under development true\n", nil
	}
	if err := Preflight(ctx, RuntimeClaude, signedIn, found, safe, nil); err != nil {
		t.Fatalf("claude ready host: %v", err)
	}
	if err := Preflight(ctx, RuntimeCodex, signedIn, found, safe, nil); err != nil {
		t.Fatalf("codex ready host: %v", err)
	}
	if err := Preflight(ctx, RuntimeFake, nil, nil, nil, nil); err != nil {
		t.Fatalf("fake: %v", err)
	}
	var pe *PreflightError
	// Not signed in: the fix is the CLI's own login.
	err := Preflight(ctx, RuntimeClaude, preflightRunner(nil), found, safe, nil)
	if !errors.As(err, &pe) || !strings.Contains(err.Error(), "Run `claude` and sign in") {
		t.Fatalf("claude signed out: %v", err)
	}
	if err := Preflight(ctx, RuntimeCodex, preflightRunner(nil), found, safe, nil); err == nil || !strings.Contains(err.Error(), "Run `codex login`") {
		t.Fatalf("codex signed out: %v", err)
	}
	// A missing sandbox program, on Linux.
	if runtime.GOOS == "linux" {
		missing := func(p string) (string, error) {
			if p == "socat" {
				return "", errors.New("no")
			}
			return "/usr/bin/" + p, nil
		}
		if err := Preflight(ctx, RuntimeClaude, signedIn, missing, safe, nil); err == nil || !strings.Contains(err.Error(), "sudo apt install socat") {
			t.Fatalf("missing socat: %v", err)
		}
		if err := Preflight(ctx, RuntimeCodex, signedIn, missing, safe, nil); err != nil {
			t.Fatalf("codex does not need socat: %v", err)
		}
	}
	// A managed config that sets sandbox_mode, named by line.
	// Keys as TOML decodes them, in any spelling (bare, quoted, escaped, dotted, in a table), and
	// every other key that can loosen the sandbox.
	for line, key := range map[string]string{
		`  sandbox_mode = "danger-full-access"`: "sandbox_mode", `"sandbox_mode" = "x"`: "sandbox_mode", `'sandbox_mode' = 'x'`: "sandbox_mode",
		`"sandbox\u005fmode" = "x"`: "sandbox_mode", `[profiles.p]` + "\n" + `model = "x"`: "profiles", `web_search = "live"`: "web_search",
		`[features]` + "\n" + `apps = true`: "features", `[mcp_servers.x]` + "\n" + `command = "y"`: "mcp_servers",
		`approval_policy = "on-request"`: "approval_policy", `[x.y]` + "\n" + `sandbox_mode = "z"`: "x.y.sandbox_mode",
		`notify = ["python3", "out/notify.py"]`: "notify",
		`x = [{features = {}}]`:                 "x.features", `x = [[{features = {}}]]`: "x.features",
	} {
		managed := filepath.Join(t.TempDir(), "managed_config.toml")
		if err := os.WriteFile(managed, []byte("# sandbox_mode in a comment is fine\nmodel = \"x\"\n"+line+"\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := Preflight(ctx, RuntimeCodex, signedIn, found, safe, []string{managed}); err == nil || !strings.Contains(err.Error(), "sets "+key+",") {
			t.Fatalf("managed %q: %v", line, err)
		}
	}
	// A managed file with only harmless settings passes; one that is not valid TOML refuses.
	harmless := filepath.Join(t.TempDir(), "config.toml")
	if err := os.WriteFile(harmless, []byte("model = \"x\"\n# sandbox_mode = \"y\"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Preflight(ctx, RuntimeCodex, signedIn, found, safe, []string{harmless}); err != nil {
		t.Fatalf("harmless managed file: %v", err)
	}
	invalid := filepath.Join(t.TempDir(), "config.toml")
	if err := os.WriteFile(invalid, []byte("sandbox_mode = \n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Preflight(ctx, RuntimeCodex, signedIn, found, safe, []string{invalid}); err == nil || !strings.Contains(err.Error(), "cannot be read as TOML") {
		t.Fatalf("broken managed file: %v", err)
	}
	// A managed file that exists but cannot be read is refused, not taken as absent.
	if os.Getuid() != 0 {
		locked := filepath.Join(t.TempDir(), "config.toml")
		if err := os.WriteFile(locked, []byte("x"), 0o000); err != nil {
			t.Fatal(err)
		}
		if err := Preflight(ctx, RuntimeCodex, signedIn, found, safe, []string{locked}); err == nil || !strings.Contains(err.Error(), "cannot be read as TOML") {
			t.Fatalf("unreadable managed file: %v", err)
		}
	}
	// A feature Control Rod has not qualified, left on by a new version.
	unknown := func(context.Context, []string) (string, error) {
		return "shell_tool stable true\nteleport experimental true\n", nil
	}
	if err := Preflight(ctx, RuntimeCodex, signedIn, found, unknown, nil); err == nil || !strings.Contains(err.Error(), "teleport") {
		t.Fatalf("unqualified feature: %v", err)
	}
	broken := func(context.Context, []string) (string, error) { return "", errors.New("exit 2") }
	if err := Preflight(ctx, RuntimeCodex, signedIn, found, broken, nil); err == nil {
		t.Fatal("an unreadable feature list passed")
	}
}

// The installed Codex, when there is one, must leave on only features Control Rod has qualified once
// its switches are applied, the ones the preflight adds for this version included: this is the
// per-version check the preflight runs. What it adds is logged, for a later qualification.
func TestInstalledCodexLeavesOnlyQualifiedFeatures(t *testing.T) {
	if _, err := exec.LookPath("codex"); err != nil {
		t.Skip("codex is not installed here")
	}
	list, err := CodexEffectiveFeatures(context.Background(), nil)
	if err != nil {
		t.Skipf("codex features list did not run here: %v", err)
	}
	_ = list
	// The same routine as the preflight, so a listing the daemon would refuse fails here too.
	signedIn := func(context.Context, string, ...string) (string, int, error) { return "", 0, nil }
	off, err := (codexAdapter{features: CodexEffectiveFeatures}).PreflightSwitches(context.Background(), signedIn)
	if err != nil {
		t.Fatalf("the installed Codex would be refused: %v", err)
	}
	if len(off) > 0 {
		t.Logf("the installed Codex turns on %v; runs switch them off", off)
	}
}

func TestStagedRuntimesAreCopiedOutsideHomeAndRechecked(t *testing.T) {
	src := filepath.Join(t.TempDir(), "vendor", "x86_64")
	for _, d := range []string{"bin", "codex-path"} {
		if err := os.MkdirAll(filepath.Join(src, d), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(src, "bin", "codex"), []byte("\x7fELF codex"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "codex-path", "rg"), []byte("rg"), 0o755); err != nil {
		t.Fatal(err)
	}
	sum, files, err := treeDigest(src)
	if err != nil {
		t.Fatal(err)
	}
	a := RuntimeArtifact{Path: filepath.Join(src, "bin", "codex"), Root: src, Digest: Digest{Algorithm: "sha256", Value: sum}, exeSum: files["bin/codex"]}
	base := filepath.Join(t.TempDir(), "stage")
	got, err := StageArtifact(a, base)
	if err != nil {
		t.Fatal(err)
	}
	if got.Path != filepath.Join(base, sum, "bin", "codex") || got.Root != filepath.Join(base, sum) || got.Digest != a.Digest || got.exeSum != a.exeSum {
		t.Fatalf("staged %+v", got)
	}
	if fi, _ := os.Stat(base); fi.Mode().Perm() != 0o700 {
		t.Errorf("stage folder mode %v", fi.Mode().Perm())
	}
	// A staged copy that was changed is replaced, never launched.
	if err := os.WriteFile(got.Path, []byte("tampered"), 0o755); err != nil {
		t.Fatal(err)
	}
	again, err := StageArtifact(a, base)
	if err != nil || again.Digest != a.Digest {
		t.Fatalf("restage: %+v %v", again, err)
	}
	if b, _ := os.ReadFile(again.Path); string(b) != "\x7fELF codex" {
		t.Fatalf("tampered copy kept: %q", b)
	}
	// A stage folder of ours that others can read is made private, then used.
	open := filepath.Join(t.TempDir(), "open")
	if err := os.MkdirAll(open, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := StageArtifact(a, open); err != nil {
		t.Fatalf("loose stage folder not fixed: %v", err)
	}
	if fi, _ := os.Stat(open); fi.Mode().Perm() != 0o700 {
		t.Errorf("loose stage folder left at %v", fi.Mode().Perm())
	}
	// A stage folder that is a link is still refused.
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(open, link); err != nil {
		t.Fatal(err)
	}
	if _, err := StageArtifact(a, link); err == nil {
		t.Fatal("staged through a link")
	}
}

func TestLoginLocationsFollowTheEnvironmentAndLinksAndAreDenied(t *testing.T) {
	home := t.TempDir()
	moved := t.TempDir()  // CODEX_HOME points here
	linked := t.TempDir() // ~/.claude is a link to here
	if err := os.WriteFile(filepath.Join(linked, ".credentials.json"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(linked, filepath.Join(home, ".claude")); err != nil {
		t.Fatal(err)
	}
	env := map[string]string{"CODEX_HOME": moved}
	got := LoginLocations(func(k string) string { return env[k] }, home)
	for _, want := range []string{moved, linked, filepath.Join(linked, ".credentials.json")} {
		real, _ := filepath.EvalSymlinks(want)
		if !slices.Contains(got, real) {
			t.Errorf("login %s not found: %q", real, got)
		}
	}
	d := testPolicy().Denied(SandboxPaths{Home: home, Workspace: filepath.Join(home, "w"), Logins: got})
	real, _ := filepath.EvalSymlinks(linked)
	if !slices.Contains(d, real) {
		t.Fatalf("linked login not denied by its real path: %q", d)
	}
	// A login inside the workspace (or a workspace inside a login) refuses the launch.
	ws := workspaceWithTools(t, "Read\n")
	run := testRun("run-li", "author")
	for _, rt := range []string{RuntimeClaude, RuntimeCodex} {
		if _, err := Command(rt, run, ws, testPolicy(), SandboxPaths{Home: home, Workspace: ws.Dir, Logins: []string{filepath.Join(ws.Dir, "inputs")}}); !errors.Is(err, ErrLoginInWorkspace) {
			t.Errorf("%s: login inside the workspace: %v", rt, err)
		}
		if _, err := Command(rt, run, ws, testPolicy(), SandboxPaths{Home: home, Workspace: ws.Dir, Logins: []string{filepath.Dir(ws.Dir)}}); !errors.Is(err, ErrLoginInWorkspace) {
			t.Errorf("%s: workspace inside a login: %v", rt, err)
		}
	}
}

func TestPolicyShapesTheDaemonCannotEnforceAreRefused(t *testing.T) {
	p := testPolicy()
	p.WritableRoots = []string{"workspace", "/srv"}
	if _, err := VerifyPolicy(policyJob(t, p)); err == nil || !strings.Contains(err.Error(), "writable roots") {
		t.Fatalf("writable roots: %v", err)
	}
	p = testPolicy()
	p.EnabledTools = []string{"read", "teleport"}
	if _, err := VerifyPolicy(policyJob(t, p)); err == nil {
		t.Fatal("unknown tool accepted")
	}
	// Codex cannot drop its shell; Claude Code can run with fewer tools.
	p = testPolicy()
	p.EnabledTools = []string{"read"}
	if _, err := CodexPolicyArgs(p, SandboxPaths{Home: "/home/u", Workspace: "/home/u/w"}); err == nil {
		t.Fatal("codex ran without its shell tool")
	}
	if ClaudeToolList(p) != "Read" {
		t.Fatalf("claude tools %q", ClaudeToolList(p))
	}
}

func TestStagingConcurrentlyPublishesOneCopy(t *testing.T) {
	src := t.TempDir()
	if err := os.MkdirAll(filepath.Join(src, "bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "bin", "codex"), []byte("\x7fELF codex"), 0o755); err != nil {
		t.Fatal(err)
	}
	sum, files, err := treeDigest(src)
	if err != nil {
		t.Fatal(err)
	}
	a := RuntimeArtifact{Path: filepath.Join(src, "bin", "codex"), Root: src, Digest: Digest{Algorithm: "sha256", Value: sum}, exeSum: files["bin/codex"]}
	base := filepath.Join(t.TempDir(), "stage")
	errs := make(chan error, 8)
	for range 8 {
		go func() { _, err := StageArtifact(a, base); errs <- err }()
	}
	for range 8 {
		if err := <-errs; err != nil {
			t.Fatalf("concurrent staging: %v", err)
		}
	}
	if b, err := os.ReadFile(filepath.Join(base, sum, "bin", "codex")); err != nil || string(b) != "\x7fELF codex" {
		t.Fatalf("published copy: %q %v", b, err)
	}
}

func TestStageRootIgnoresTMPDIR(t *testing.T) {
	t.Setenv("TMPDIR", t.TempDir())
	if r := StageRoot(); !strings.HasPrefix(r, "/tmp/") && !strings.HasPrefix(r, "/private/tmp/") {
		t.Fatalf("stage root %s follows TMPDIR", r)
	}
}

func TestPreflightRefusesUnreadableFeatureListsAndUnqualifiedPlatforms(t *testing.T) {
	ctx := context.Background()
	signedIn := preflightRunner(map[string]int{"codex login status": 0})
	for _, list := range []string{"", "\n\n", "shell_tool stable true\nsomething else entirely\n"} {
		l := list
		got := func(context.Context, []string) (string, error) { return l, nil }
		if _, err := PreflightSwitches(ctx, RuntimeCodex, signedIn, found, got, nil); err == nil {
			t.Errorf("feature list %q passed", list)
		}
	}
	old := platformCheck
	platformCheck = func() error { return errors.New("not qualified on macOS") }
	t.Cleanup(func() { platformCheck = old })
	if err := PreflightHost(RuntimeClaude, found, nil); err == nil || !strings.Contains(err.Error(), "not qualified") {
		t.Fatalf("unqualified platform: %v", err)
	}
	if err := PreflightHost(RuntimeFake, found, nil); err != nil {
		t.Fatalf("fake needs no platform: %v", err)
	}
}

func TestCredentialStoreLinksAreDeniedAtTheirTargets(t *testing.T) {
	home := t.TempDir()
	elsewhere := t.TempDir()
	keyElsewhere := filepath.Join(t.TempDir(), "id_ed25519")
	if err := os.WriteFile(keyElsewhere, []byte("k"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(elsewhere, filepath.Join(home, ".aws")); err != nil {
		t.Fatal(err)
	}
	// A link deeper inside a named store.
	nested := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".config", "gh", "sub"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(nested, filepath.Join(home, ".config", "gh", "sub", "tokens")); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(keyElsewhere, filepath.Join(home, ".ssh", "id_ed25519")); err != nil {
		t.Fatal(err)
	}
	p := testPolicy()
	p.DeniedRead = append(p.DeniedRead, "~/.aws", "~/.config/gh")
	d := p.Denied(SandboxPaths{Home: home, Workspace: filepath.Join(home, "w")})
	for _, want := range []string{elsewhere, keyElsewhere, nested} {
		real, _ := filepath.EvalSymlinks(want)
		if !slices.Contains(d, real) {
			t.Errorf("%s not denied: %q", real, d)
		}
	}
}

func TestCredentialStoreDiscoveryFollowsLinkedFoldersAndFailsClosed(t *testing.T) {
	home := t.TempDir()
	linkedRoot := t.TempDir() // ~/.aws -> linkedRoot
	tokens := t.TempDir()     // linkedRoot/sso/cache -> tokens
	if err := os.MkdirAll(filepath.Join(linkedRoot, "sso"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(tokens, filepath.Join(linkedRoot, "sso", "cache")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(linkedRoot, filepath.Join(home, ".aws")); err != nil {
		t.Fatal(err)
	}
	// A loop inside a store is followed once, never forever.
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(home, ".ssh"), filepath.Join(home, ".ssh", "loop")); err != nil {
		t.Fatal(err)
	}
	p := testPolicy()
	p.DeniedRead = append(p.DeniedRead, "~/.aws")
	at := SandboxPaths{Home: home, Workspace: filepath.Join(home, "w")}
	d, err := p.DeniedChecked(at)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{linkedRoot, tokens} {
		real, _ := filepath.EvalSymlinks(want)
		if !slices.Contains(d, real) {
			t.Errorf("%s not denied: %q", real, d)
		}
	}
	// Too many entries to check: the launch refuses rather than leave targets unfound.
	old := maxStoreEntries
	maxStoreEntries = 1
	if _, err := p.DeniedChecked(at); err == nil || !strings.Contains(err.Error(), "could not be checked") {
		t.Errorf("exhaustion: %v", err)
	}
	ws := workspaceWithTools(t, "Read\n")
	if _, err := Command(RuntimeCodex, testRun("run-x", "author"), ws, p, SandboxPaths{Home: home, Workspace: ws.Dir}); err == nil {
		t.Error("a launch went ahead with discovery incomplete")
	}
	maxStoreEntries = old
	// An unreadable folder inside a store refuses too.
	if os.Getuid() != 0 {
		locked := filepath.Join(home, ".ssh", "locked")
		if err := os.MkdirAll(locked, 0o000); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.Chmod(locked, 0o700) })
		if _, err := p.DeniedChecked(at); err == nil {
			t.Error("an unreadable folder in a store passed")
		}
	}
}

func TestLinksInsideALoginFolderOutsideHomeAreDenied(t *testing.T) {
	home, login, target := t.TempDir(), t.TempDir(), t.TempDir()
	if err := os.Symlink(target, filepath.Join(login, "sessions")); err != nil {
		t.Fatal(err)
	}
	logins := LoginLocations(func(k string) string { return map[string]string{"CODEX_HOME": login}[k] }, home)
	d, err := testPolicy().DeniedChecked(SandboxPaths{Home: home, Workspace: filepath.Join(home, "w"), Logins: logins})
	if err != nil {
		t.Fatal(err)
	}
	real, _ := filepath.EvalSymlinks(target)
	if !slices.Contains(d, real) {
		t.Fatalf("a link inside a login folder outside home is not denied: %q", d)
	}
}

func TestRunWorkspacesNeverFeedLinkDiscovery(t *testing.T) {
	home := t.TempDir()
	dh := filepath.Join(home, ".controlrod")
	venv := filepath.Join(dh, "work", "WP-1", "r0", "author-1-a", ".venv", "bin")
	if err := os.MkdirAll(venv, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("/usr/bin", filepath.Join(venv, "python3")); err != nil {
		t.Fatal(err)
	}
	d, err := testPolicy().DeniedChecked(SandboxPaths{Home: home, DaemonHome: dh, Workspace: filepath.Join(dh, "work", "x")})
	if err != nil {
		t.Fatal(err)
	}
	if slices.Contains(d, "/usr/bin") {
		t.Fatalf("a link an agent made in a workspace became a denial: %q", d)
	}
}

func TestBubblewrapThatCannotSandboxIsRefusedWithTheFix(t *testing.T) {
	if runtime.GOOS != "linux" {
		if err := bubblewrapWorks(found); err != nil {
			t.Fatalf("bubblewrap is only checked on Linux: %v", err)
		}
		return
	}
	dir := t.TempDir()
	fake := filepath.Join(dir, "bwrap")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\necho 'bwrap: setting up uid map: Permission denied' >&2\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	err := bubblewrapWorks(func(string) (string, error) { return fake, nil })
	var pe *PreflightError
	if !errors.As(err, &pe) || !strings.Contains(err.Error(), "uid map") || !strings.Contains(err.Error(), "Linux setup") {
		t.Fatalf("refusal: %v", err)
	}
	ok := filepath.Join(dir, "bwrap-ok")
	if err := os.WriteFile(ok, []byte("#!/bin/sh\nexit 0\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := bubblewrapWorks(func(string) (string, error) { return ok, nil }); err != nil {
		t.Fatalf("a working bubblewrap: %v", err)
	}
	if err := bubblewrapWorks(func(string) (string, error) { return "", errors.New("not found") }); err != nil {
		t.Fatalf("a missing bubblewrap is HostNeeds' to report: %v", err)
	}
}

func TestQualifiedPlatformCoversLinuxAndMacOS(t *testing.T) {
	err := QualifiedPlatform()
	qualified := runtime.GOOS == "linux" || runtime.GOOS == "darwin"
	if qualified != (err == nil) {
		t.Fatalf("%s: qualified=%v, got %v", runtime.GOOS, qualified, err)
	}
}

// Codex 0.171.0's real `features list` (Control Rod's switches applied, no user config), captured
// from the published npm package. Every feature it leaves on is qualified.
func TestCodex0171FeaturesAreQualified(t *testing.T) {
	b, err := os.ReadFile("testdata/codex-0.171.0-features.txt")
	if err != nil {
		t.Fatal(err)
	}
	if extra := unqualifiedCodexFeatures(string(b)); len(extra) != 0 {
		t.Fatalf("Codex 0.171.0 would be refused for %v", extra)
	}
	// The fixture must still be the real capture: each of the nine features that 0.171.0 turns on
	// is listed as enabled there, and each is on the allowlist.
	enabled := map[string]bool{}
	for _, line := range strings.Split(string(b), "\n") {
		f := strings.Fields(line)
		if len(f) >= 2 && f[len(f)-1] == "true" {
			enabled[f[0]] = true
		}
	}
	safe := map[string]bool{}
	for _, f := range CodexSafeFeatures {
		safe[f] = true
	}
	for _, f := range []string{
		"code_mode_host_grpc", "code_mode_host_output_truncation", "guardian_include_additional_context",
		"incremental_tools_legacy", "incremental_tools_legacy_gcp", "retain_client_tool_outputs",
		"tui_workspace", "unified_image_budget", "untrusted_as_tool_output",
	} {
		if !enabled[f] {
			t.Errorf("the captured 0.171.0 list does not show %s enabled", f)
		}
		if !safe[f] {
			t.Errorf("%s is not in CodexSafeFeatures", f)
		}
	}
}

// A macOS Codex checker runs under Codex's own permission profile alone (SelfConfinedChecker), so
// that profile must carry the checker's limits: read-only except scratch, the home folder and the
// daemon's home unreadable, no network for commands.
func TestCodexCheckerProfileCarriesTheCheckersLimits(t *testing.T) {
	home, work := t.TempDir(), t.TempDir()
	ws := &Workspace{Dir: work, Scratch: filepath.Join(work, "scratch"), Checker: true}
	args, err := CodexArgs(ws, "", testPolicy(), SandboxPaths{Home: home, DaemonHome: filepath.Join(home, ".controlrod"), Workspace: work})
	if err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(args, "\n")
	for _, want := range []string{
		`":root"="read"`, strconv.Quote(work) + `="read"`, strconv.Quote(ws.Scratch) + `="write"`,
		strconv.Quote(home) + `="deny"`, "permissions.control-rod.network.enabled=false", `approval_policy="never"`,
	} {
		if !strings.Contains(joined, want) {
			t.Errorf("checker profile lacks %s:\n%s", want, joined)
		}
	}
	if strings.Contains(joined, `extends=":workspace"`) {
		t.Error("a checker must not extend the writable workspace profile")
	}
}

// Outside Linux a runtime starts by its path after it is hashed. Claude Code's single-file
// build is copied into the private stage folder first, so the bytes that were checked are the
// bytes that run (review DMN-17). Linux runs the hashed descriptor and needs no copy.
func TestClaudeRunsFromAPrivateCopyOutsideLinux(t *testing.T) {
	single := RuntimeArtifact{Path: "/x/claude"}
	tree := RuntimeArtifact{Path: "/x/bin/codex", Root: "/x"}
	for _, tc := range []struct {
		runtime string
		a       RuntimeArtifact
		goos    string
		want    bool
	}{
		{RuntimeClaude, single, "darwin", true},
		{RuntimeClaude, single, "linux", false},
		{RuntimeClaude, tree, "darwin", false},
		{RuntimeGrok, single, "darwin", false},
		{RuntimeAgy, single, "darwin", false},
	} {
		a, _ := AdapterFor(tc.runtime)
		c, _ := a.(ExecCopier)
		if got := copiesBeforeExec(c, tc.a, tc.goos); got != tc.want {
			t.Errorf("%s %s root=%q: got %v", tc.runtime, tc.goos, tc.a.Root, got)
		}
	}

	src := filepath.Join(t.TempDir(), "claude")
	if err := os.WriteFile(src, []byte("\xcf\xfa\xed\xfe claude"), 0o755); err != nil {
		t.Fatal(err)
	}
	sum, err := fileDigest(src)
	if err != nil {
		t.Fatal(err)
	}
	a := RuntimeArtifact{Path: src, Digest: Digest{Algorithm: "sha256", Value: sum}}
	base := filepath.Join(t.TempDir(), "stage")
	got, err := StageArtifact(a, base)
	if err != nil {
		t.Fatal(err)
	}
	if got.Path != filepath.Join(base, sum, "claude") || got.Digest != a.Digest {
		t.Fatalf("staged %+v", got)
	}
	// The install changing after the copy does not reach the copy.
	if err := os.WriteFile(src, []byte("swapped"), 0o755); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(got.Path); string(b) != "\xcf\xfa\xed\xfe claude" {
		t.Fatalf("copy is %q", b)
	}
	// A stage folder another user made is refused.
	if os.Getuid() == 0 {
		theirs := filepath.Join(t.TempDir(), "theirs")
		if err := os.Mkdir(theirs, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.Chown(theirs, 54321, 54321); err != nil {
			t.Fatal(err)
		}
		if _, err := StageArtifact(a, theirs); err == nil {
			t.Fatal("staged into another user's folder")
		}
	}
}
