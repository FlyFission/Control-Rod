package runner

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/BurntSushi/toml"
	"github.com/flyfission/control-rod/daemon/internal/digest"
)

// SandboxPolicy is what a run's agent actions may touch (workbench specification 23; ADR 0021;
// plan task 6.1). The control plane resolves one per run and binds it to the run by digest; the
// daemon derives every CLI setting from it and from nothing else.
type SandboxPolicy struct {
	ID              string   `json:"id"`
	Version         int      `json:"version"`
	OrgID           string   `json:"org_id"`
	Driver          string   `json:"driver"`
	DeniedRead      []string `json:"denied_read"`
	WritableRoots   []string `json:"writable_roots"`
	AllowedHosts    []string `json:"allowed_hosts"`
	EnabledTools    []string `json:"enabled_tools"`
	MandatoryClaims []string `json:"mandatory_claims"`
}

// PolicyRef is how a run cites the policy version it runs under.
type PolicyRef struct {
	ID      string `json:"id"`
	Version int    `json:"version"`
	Digest  Digest `json:"digest"`
}

// DriverNativeCLI is each CLI's own sandbox with settings Control Rod passes (ADR 0021).
const DriverNativeCLI = "native-cli"

// ErrNoPolicy refuses an agent CLI launch that has no verified sandbox policy. There is no
// unsandboxed fallback.
var ErrNoPolicy = errors.New("the job carries no sandbox policy, so no agent CLI is started; update the control plane")

// VerifyPolicy checks the job's policy against the digest the control plane sent and the one it
// recorded on the run, and returns it. Any mismatch refuses the launch: the policy that reached
// the daemon must be exactly the one the run cites.
func VerifyPolicy(job Job) (*SandboxPolicy, error) {
	if len(job.SandboxPolicyRaw) == 0 || job.SandboxPolicyDigest == nil || job.Run.SandboxPolicy == nil {
		return nil, ErrNoPolicy
	}
	sum, err := digest.CanonicalSHA256(job.SandboxPolicyRaw)
	if err != nil {
		return nil, fmt.Errorf("the job's sandbox policy is not canonical JSON: %w", err)
	}
	if sum != job.SandboxPolicyDigest.Value || sum != job.Run.SandboxPolicy.Digest.Value {
		return nil, fmt.Errorf("the job's sandbox policy does not match the digest the run records (%s)", short(job.Run.SandboxPolicy.Digest.Value))
	}
	var p SandboxPolicy
	if err := json.Unmarshal(job.SandboxPolicyRaw, &p); err != nil {
		return nil, fmt.Errorf("read sandbox policy: %w", err)
	}
	if p.ID != job.Run.SandboxPolicy.ID || p.Version != job.Run.SandboxPolicy.Version {
		return nil, fmt.Errorf("the job's sandbox policy is %s v%d, but the run cites %s v%d", p.ID, p.Version, job.Run.SandboxPolicy.ID, job.Run.SandboxPolicy.Version)
	}
	if p.Driver != DriverNativeCLI {
		return nil, fmt.Errorf("sandbox driver %q is not available on this daemon", p.Driver)
	}
	if len(p.DeniedRead) == 0 {
		return nil, errors.New("the sandbox policy denies no reads, which no policy may do")
	}
	// The launch enforces exactly the workspace as the only writable root; anything else is refused
	// rather than carried out differently.
	if !slices.Equal(p.WritableRoots, []string{"workspace"}) {
		return nil, fmt.Errorf("sandbox policy writable roots %q are not supported by this daemon; only the workspace is", p.WritableRoots)
	}
	for _, t := range p.EnabledTools {
		if _, ok := claudeTools[t]; !ok {
			return nil, fmt.Errorf("sandbox policy tool %q is not one this daemon knows", t)
		}
	}
	return &p, nil
}

// SandboxPaths are the concrete paths a policy's denials name on this host.
type SandboxPaths struct {
	Home       string
	DaemonHome string
	Workspace  string
	// Logins are where the CLIs keep their logins when moved out of the home folder
	// (CODEX_HOME, CLAUDE_CONFIG_DIR), resolved; each is denied like the home folder's own.
	Logins []string
	// LoginCopies are folders holding per-run copies of a login (the disposable Codex homes),
	// denied to every agent like a login.
	LoginCopies []string
}

// Denied expands the policy's denied reads for this host: `~` is the home folder, and the
// daemon's own home is always added (its token, outbox, receipts and other runs' workspaces). A
// path that does not exist is kept: a denial must hold for a file created during the run.
func (p *SandboxPolicy) Denied(at SandboxPaths) []string {
	out, _ := p.DeniedChecked(at)
	return out
}

// DeniedChecked is Denied, and says when the discovery of links inside a named credential store
// could not finish (an unreadable folder, too many entries): a launch then refuses, since a target
// it did not find stays readable.
func (p *SandboxPolicy) DeniedChecked(at SandboxPaths) ([]string, error) {
	seen := map[string]bool{}
	var out []string
	add := func(x string) {
		x = filepath.Clean(x)
		if !seen[x] {
			seen[x] = true
			out = append(out, x)
		}
	}
	for _, d := range p.DeniedRead {
		switch {
		case d == "~":
			add(at.Home)
		case strings.HasPrefix(d, "~/"):
			add(filepath.Join(at.Home, d[2:]))
		case filepath.IsAbs(d):
			add(d)
		}
	}
	if at.DaemonHome != "" {
		add(at.DaemonHome)
	}
	for _, l := range at.Logins {
		add(l)
	}
	for _, l := range at.LoginCopies {
		add(l)
	}
	// A named credential store that is a link, or that holds links, is denied at the real paths
	// too: hiding the home folder hides the link, not what it points to. The walk follows linked
	// folders (each real folder once), so a link inside a linked folder is found too.
	// A target already inside a denied path that does not contain the workspace (for example an
	// internal symlink inside ~/.codex/packages/node_modules) is already covered by that denial
	// and does not need to be repeated in the policy argument list.
	alreadyCovered := func(target string) bool {
		for _, existing := range out {
			if at.Workspace != "" && within(at.Workspace, existing) {
				continue
			}
			if within(target, existing) {
				return true
			}
		}
		return false
	}
	visited := map[string]bool{}
	entries := 0
	deadline := time.Now().Add(maxStoreWalk)
	var walk func(dir string) error
	var walkCanonical func(real string) error
	walkCanonical = func(real string) error {
		if visited[real] {
			return nil
		}
		visited[real] = true
		list, err := os.ReadDir(real)
		if err != nil {
			return err
		}
		for _, e := range list {
			entries++
			if entries > maxStoreEntries || (entries&4095 == 0 && time.Now().After(deadline)) {
				return fmt.Errorf("more entries than can be checked for links (%d after %s)", entries, maxStoreWalk)
			}
			child := filepath.Join(real, e.Name())
			if e.Type()&os.ModeSymlink != 0 {
				if err := walk(child); err != nil {
					return err
				}
			} else if e.IsDir() {
				if err := walkCanonical(child); err != nil {
					return err
				}
			}
		}
		return nil
	}
	walk = func(dir string) error {
		real, err := filepath.EvalSymlinks(dir)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return nil // a dangling link reaches nothing
			}
			return err
		}
		if real != dir && !alreadyCovered(real) {
			add(real)
		}
		if visited[real] {
			return nil
		}
		fi, err := os.Stat(real)
		if err != nil {
			return err
		}
		if !fi.IsDir() {
			visited[real] = true
			return nil
		}
		return walkCanonical(real)
	}
	for _, d := range slices.Clone(out) {
		// Named stores in the home folder, and login folders wherever they are. Never the daemon's
		// home: it holds run workspaces, whose links agents make, and is denied whole anyway.
		if at.DaemonHome != "" && within(d, at.DaemonHome) {
			continue
		}
		store := at.Home != "" && d != at.Home && within(d, at.Home)
		if !store && !slices.Contains(at.Logins, d) {
			continue
		}
		if err := walk(d); err != nil {
			return out, fmt.Errorf("the credential store %s could not be checked for links (%v), so what it links to could stay readable; fix its permissions or remove it", d, err)
		}
	}
	return out, nil
}

// maxStoreEntries and maxStoreWalk bound the walk of the named credential stores for links. Login
// folders hold tens of thousands of session files (about 40,000 on the development machine, walked
// in tens of milliseconds); the bounds stop a link into a huge tree, and the launch then refuses.
var (
	maxStoreEntries = 1_000_000
	maxStoreWalk    = 15 * time.Second
)

// LoginLocations are where the CLIs keep their logins, wherever they really are: the folders the
// environment names (CODEX_HOME, CLAUDE_CONFIG_DIR) and the default folders and login files in the
// home folder, each resolved through links (ADR 0021's denied read set). A login inside the home
// folder is covered by the home denial; one a link points outside it is denied by its real path.
func LoginLocations(getenv func(string) string, home string) []string {
	cands := []string{
		filepath.Join(home, ".claude"), filepath.Join(home, ".codex"), filepath.Join(home, ".claude.json"),
		filepath.Join(home, ".claude", ".credentials.json"), filepath.Join(home, ".codex", "auth.json"),
	}
	for _, k := range []string{"CODEX_HOME", "CLAUDE_CONFIG_DIR"} {
		if v := getenv(k); v != "" {
			cands = append(cands, v, filepath.Join(v, "auth.json"), filepath.Join(v, ".credentials.json"))
		}
	}
	var out []string
	for _, c := range cands {
		abs, err := filepath.Abs(c)
		if err != nil {
			continue
		}
		real, err := filepath.EvalSymlinks(abs)
		if err != nil {
			continue // absent: nothing to read
		}
		for _, p := range []string{abs, real} {
			if !slices.Contains(out, p) {
				out = append(out, p)
			}
		}
	}
	return out
}

// ErrLoginInWorkspace refuses a layout where a CLI login lies inside the run's workspace, which no
// sandbox here can keep from the agent.
var ErrLoginInWorkspace = errors.New("a CLI login is inside the run's workspace; move the workspace (CONTROLROD_HOME) or the login")

// outermost keeps only denials no other denial contains, and only those that exist: Codex's
// bubblewrap cannot mount a denial inside a denied folder (measured in evidence/phase6), a nested
// denial adds nothing to its parent's, and a path that does not exist can only appear by a write,
// which the profile confines to the workspace. A denied folder that holds the workspace (the home
// folder, the daemon's home) is denied whole: Codex's :workspace keeps the workspace itself usable,
// and anything created in that folder later is covered too.
func outermost(paths []string) []string {
	var out []string
	for _, p := range paths {
		if p == "" || slices.Contains(out, p) {
			continue
		}
		if _, err := os.Lstat(p); err != nil {
			continue
		}
		nested := false
		for _, q := range paths {
			if q != p && within(p, q) {
				nested = true
				break
			}
		}
		if !nested {
			out = append(out, p)
		}
	}
	return out
}

// within reports whether path is dir or inside it.
func within(path, dir string) bool {
	rel, err := filepath.Rel(dir, path)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, "../")
}

// Claude Code tools for each tool the policy enables (ADR 0021's allowlist).
var claudeTools = map[string][]string{
	"command": {"Bash"},
	"read":    {"Read"},
	"edit":    {"Edit"},
	"write":   {"Write"},
	"search":  {"Grep", "Glob"},
}

// ClaudeToolList is the --tools value: only built-in tools the policy enables.
func ClaudeToolList(p *SandboxPolicy) string {
	var out []string
	for _, t := range p.EnabledTools {
		out = append(out, claudeTools[t]...)
	}
	return strings.Join(out, ",")
}

// ClaudeSettings is the --settings value for a run (ADR 0021): the command sandbox on, failing
// closed, with no unsandboxed retry; reads outside the workspace blocked for commands and file
// tools alike; the denied paths named again as rules; network only to the policy's hosts; and,
// when set, the PermissionRequest hook that records refusals (plan task 2.9).
//
// Claude Code refuses writes inside a denied folder, so a denial that contains the workspace (the
// home folder, the daemon's home) is left to blockReadsOutsideWorkingDirectories, which covers
// it without closing the workspace (measured in evidence/phase6).
func ClaudeSettings(p *SandboxPolicy, at SandboxPaths, hookFile string) string {
	var deny, rules []string
	for _, d := range p.Denied(at) {
		if within(at.Workspace, d) {
			continue
		}
		deny = append(deny, d)
		rules = append(rules, "Read(/"+d+")", "Read(/"+d+"/**)", "Edit(/"+d+")", "Edit(/"+d+"/**)")
	}
	hosts := append([]string{}, p.AllowedHosts...)
	settings := map[string]any{
		"sandbox": map[string]any{
			"enabled": true, "failIfUnavailable": true, "allowUnsandboxedCommands": false,
			// Bash runs only as the role's allowlist permits, and then always sandboxed.
			"autoAllowBashIfSandboxed": false,
			"filesystem":               map[string]any{"denyRead": nonNil(deny)},
			"network":                  map[string]any{"allowedDomains": nonNil(hosts)},
		},
		"permissions": map[string]any{
			"defaultMode":                         ClaudePermissionMode,
			"blockReadsOutsideWorkingDirectories": true,
			"deny":                                nonNil(rules),
		},
	}
	if hookFile != "" {
		settings["hooks"] = permissionHook(hookFile)
	}
	return encodeJSON(settings)
}

func nonNil(xs []string) []string {
	if xs == nil {
		return []string{}
	}
	return xs
}

func encodeJSON(v any) string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
	return strings.TrimSpace(buf.String())
}

// ClaudeIsolationArgs keep everything the run did not declare out of a Claude Code launch: no MCP
// server, no user, project or local settings (and so no user hooks, plugins or memory files), no
// skills or slash commands, and nothing persisted (measured in evidence/phase6 with a positive
// control that leaks each of them without these arguments). --restricted confines the file tools
// to the working directory by rule and refuses bypassing permissions; it removes command tools
// unless --tools names them, and the policy's --tools does.
func ClaudeIsolationArgs() []string {
	return []string{"--restricted", "--strict-mcp-config", "--mcp-config", `{"mcpServers":{}}`, "--setting-sources", "",
		"--disable-slash-commands", "--no-session-persistence"}
}

// CodexDisabledFeatures are Codex features that would give an agent a way to act outside the
// command sandbox, or bring in configuration the run did not declare. Each is switched off on
// every run; CodexSafeFeatures lists what may stay on. A newer Codex that turns on anything else
// has it switched off too (PreflightSwitches), so an update never widens what a run can reach and
// never takes Codex out of work; one that will not switch off is refused.
var CodexDisabledFeatures = []string{
	"apps", "browser_use", "browser_use_external", "browser_use_full_cdp_access",
	"computer_use", "daemon_auto_start", "deferred_tool_world_state", "goals", "guardian_approval", "hooks", "image_generation",
	"in_app_browser", "in_app_local_automation", "memories", "multi_agent", "plugin_discovery_prefetch",
	"plugin_sharing", "plugins", "remote_plugin", "shell_snapshot", "skill_mcp_dependency_install",
	"skill_search", "tool_call_mcp_elicitation", "tool_suggest", "view_image", "workspace_dependencies",
}

// CodexSafeFeatures may stay enabled: they change how Codex talks to its own provider or renders
// output, not what an agent action can reach.
// The nine features Codex 0.171.0 added (code_mode_host_grpc, code_mode_host_output_truncation,
// guardian_include_additional_context, incremental_tools_legacy, incremental_tools_legacy_gcp,
// retain_client_tool_outputs, tui_workspace, unified_image_budget, untrusted_as_tool_output) were
// read in codex-rs/features/src/lib.rs at rust-v0.171.0: transport, context rendering, image
// budgets, Bedrock/GCP tool publishing and TUI-only behavior; none adds a tool or reach (change
// record codex-0171-mac-install, evidence/codex-0.171.0-features.md).
// daemon_updates (on from 0.175.0) governs the self-updates of Codex's background app-server
// daemon. Codex lets only managed requirements set it, so --disable cannot turn it off, and that
// refused every Codex 0.175.0 and newer. A run never starts that daemon (daemon_auto_start is
// switched off and reports off), so the feature has nothing to act on and reaches nothing (change
// record one-button-agent-updates, evidence/codex-daemon-updates.md).
var CodexSafeFeatures = []string{
	"api_key_cyber_access_programs", "api_key_model_discovery", "auth_elicitation", "bedrock_setup_wizard",
	"browser_annotation_api", "cli_daybreak", "daemon_updates", "code_mode_host", "code_mode_host_grpc", "code_mode_host_output_truncation", "code_mode_interrupt", "compaction_image_budget",
	"content_item_kinds", "enable_request_compression", "fast_mode", "guardian_include_additional_context", "guardian_reuse_parent_compaction",
	"in_app_chat", "in_app_dictation", "in_app_updates", "in_app_voice", "incremental_tools",
	"incremental_tools_legacy", "incremental_tools_legacy_gcp",
	"instant_interrupt", "mcp_oauth_refresh_coordination", "mentions_v2", "prediction_preserve_parent_tools",
	"reasoning_effort_override", "retain_client_tool_outputs", "shell_tool", "sleep_tool", "system_proxy_fallback", "tui_workspace", "ultrafast_mode",
	"unbounded_connection_retries", "unified_exec", "unified_exec_tty", "unified_image_budget", "untrusted_as_tool_output", "write_stdin_approval",
}

// CodexPolicyArgs is Codex's permission profile for a run, passed as overrides so the user's
// config.toml is never written (ADR 0021): agent actions are confined to the workspace, read none
// of the denied paths (a denied folder that contains the workspace still leaves the workspace
// usable for Codex; measured in evidence/phase6), have no network, inherit only the core
// environment, and never ask to run unsandboxed. sandbox_mode is never set, because Codex ignores
// a permission profile whenever it is.
func CodexPolicyArgs(p *SandboxPolicy, at SandboxPaths) ([]string, error) {
	return codexPolicyArgsFor(nil, p, at)
}

func codexPolicyArgsFor(ws *Workspace, p *SandboxPolicy, at SandboxPaths) ([]string, error) {
	if len(p.AllowedHosts) > 0 {
		return nil, errors.New("Codex cannot limit an agent's network to named hosts, so it cannot run under this policy")
	}
	// Codex's shell and patch tools cannot be switched off one by one, so it runs only under a
	// policy that enables them all.
	for _, t := range []string{"command", "read", "edit", "write", "search"} {
		if !slices.Contains(p.EnabledTools, t) {
			return nil, fmt.Errorf("Codex cannot run without its %s tool, so it cannot run under this policy", t)
		}
	}
	checker := ws != nil && ws.Checker
	fs := map[string]string{":slash_tmp": "read", ":tmpdir": "read"}
	if checker {
		// A checker workspace is mounted read-only by Control Rod's outer bwrap, with only scratch
		// writable. Explicitly declaring :root=read + ws.Dir=read + scratch=write (instead of
		// extends=":workspace") avoids Codex's nested bwrap attempting to mkdir protected dotdirs
		// on a read-only workspace while keeping every denied host path blocked.
		fs[":root"] = "read"
		if ws.Dir != "" {
			fs[ws.Dir] = "read"
		}
		if ws.Scratch != "" {
			fs[ws.Scratch] = "write"
		}
	}
	for _, d := range outermost(p.Denied(at)) {
		fs[d] = "deny"
	}
	isolated := ws != nil && ws.Checker && ws.IsolatedLoginHome != ""
	if isolated {
		// Every run's login home holds a credential copy and a session rollout: Codex reads and
		// writes its own itself, but the agent's commands see none of them. The folder they are made
		// in is denied whole, so a home made after this run started is covered too.
		fs[filepath.Dir(ws.IsolatedLoginHome)] = "deny"
	}
	keys := make([]string, 0, len(fs))
	for k := range fs {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var inline []string
	for _, k := range keys {
		inline = append(inline, fmt.Sprintf("%s=%q", tomlString(k), fs[k]))
	}
	args := []string{"--ignore-user-config", "--ignore-rules"}
	if !isolated {
		// With no per-run login home, nothing may be recorded in the real one. A checker that has
		// its own disposable home records its session there instead, because the rollout is the
		// only place Codex names the model it ran.
		args = append(args, "--ephemeral")
	}
	args = append(args, "-c", `default_permissions="control-rod"`)
	if !checker {
		args = append(args, "-c", `permissions.control-rod.extends=":workspace"`)
	}
	args = append(args,
		"-c", "permissions.control-rod.filesystem={"+strings.Join(inline, ",")+"}",
		"-c", "permissions.control-rod.network.enabled=false",
		"-c", `approval_policy="never"`,
		// Hosted web search is a provider-side tool outside the command sandbox (ADR 0021: off).
		"-c", `web_search="disabled"`,
		// Notification commands run outside the sandbox when a turn ends: none.
		"-c", "notify=[]",
		"-c", `shell_environment_policy.inherit="core"`,
	)
	for _, f := range CodexDisabledFeatures {
		args = append(args, "--disable", f)
	}
	if ws != nil {
		for _, f := range ws.CodexSwitchedOff {
			if !codexFeatureName.MatchString(f) || slices.Contains(CodexSafeFeatures, f) {
				return nil, fmt.Errorf("Codex feature %q cannot be switched off for this run", f)
			}
			if !slices.Contains(CodexDisabledFeatures, f) {
				args = append(args, "--disable", f)
			}
		}
	}
	return args, nil
}

// tomlString quotes a key as a TOML basic string.
func tomlString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

// agentEnvKeys are the only environment variables an agent CLI (and so every action it runs)
// receives: no provider, cloud or proxy credentials, and no sockets (ADR 0021's environment
// condition). The CLI finds its own login in its own folder.
var agentEnvKeys = map[string]bool{
	"HOME": true, "USER": true, "LOGNAME": true, "SHELL": true, "PATH": true, "LANG": true, "LANGUAGE": true,
	"TZ": true, "TERM": true, "TMPDIR": true, "CODEX_HOME": true, "CLAUDE_CONFIG_DIR": true, "NO_COLOR": true,
	"COLORTERM": true,
}

// AgentEnv is the allowlisted environment for an agent CLI. PATH loses entries on WSL's Windows
// drives, so no Windows program is found by name from inside a run.
func AgentEnv(environ []string) []string {
	out := []string{}
	for _, kv := range environ {
		k, v, ok := strings.Cut(kv, "=")
		if !ok || (!agentEnvKeys[k] && !strings.HasPrefix(k, "LC_")) {
			continue
		}
		if k == "PATH" {
			v = withoutWindowsDrives(v)
		}
		out = append(out, k+"="+v)
	}
	return out
}

func withoutWindowsDrives(path string) string {
	var keep []string
	for _, p := range filepath.SplitList(path) {
		if p == "/mnt" || strings.HasPrefix(p, "/mnt/") {
			continue
		}
		keep = append(keep, p)
	}
	return strings.Join(keep, string(os.PathListSeparator))
}

// QualifiedPlatform says whether the native sandbox launch has been qualified on this host's
// platform (ADR 0021, per platform). WSL2 was first (evidence/phase6); native Linux and macOS passed
// the same launch qualification with the same pinned CLIs (.nuclear/changes/mac-linux-agents/). Any
// other platform is refused until the qualification passes there.
func QualifiedPlatform() error {
	if runtime.GOOS == "linux" || runtime.GOOS == "darwin" {
		return nil
	}
	return fmt.Errorf("the agent sandbox is qualified on WSL2, native Linux and macOS, not on %s; run the qualification here (spikes/runtime-confinement) before it is offered", platformName())
}

func platformName() string {
	if runtime.GOOS == "linux" {
		return "native Linux"
	}
	if runtime.GOOS == "darwin" {
		return "macOS"
	}
	return runtime.GOOS
}

// HostNeeds are the programs each CLI's sandbox needs on this platform (ADR 0021 preflight): on
// Linux and WSL2, bubblewrap for both, and socat for Claude Code's network proxy. macOS uses each
// CLI's built-in Seatbelt profile and needs nothing extra.
func HostNeeds(rt string) []HostNeed {
	if runtime.GOOS != "linux" {
		return nil
	}
	needs := []HostNeed{{Program: "bwrap", Fix: "Install bubblewrap (on Ubuntu: `sudo apt install bubblewrap`)"}}
	if a, ok := AdapterFor(rt); ok {
		if h, ok := a.(HostNeeder); ok {
			needs = append(needs, h.ExtraHostNeeds()...)
		}
	}
	return needs
}

func hostLabel(rt string) string {
	if a, ok := AdapterFor(rt); ok {
		if name := a.DisplayName(); name != "" {
			return name
		}
	}
	return rt
}

// platformCheck is QualifiedPlatform; tests replace it to exercise the rest of the preflight anywhere.
var platformCheck = QualifiedPlatform

// sandboxCheck runs bubblewrap once, on Linux and WSL2, the way both CLIs' sandboxes use it (a new
// user and network namespace over a read-only root), so a host where it is installed but cannot
// create a sandbox is refused with the fix before any run, not when the CLI starts. Ubuntu 24.04
// and later block it by default. Tests replace it.
var sandboxCheck = bubblewrapWorks

func bubblewrapWorks(lookPath func(string) (string, error)) error {
	if runtime.GOOS != "linux" {
		return nil
	}
	bwrap, err := lookPath("bwrap")
	if err != nil {
		return nil // HostNeeds names the missing program and its fix
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	probe := exec.CommandContext(ctx, bwrap, "--unshare-user", "--unshare-net", "--ro-bind", "/", "/", "--dev", "/dev", "true")
	probe.WaitDelay = probeWaitDelay
	out, err := probe.CombinedOutput()
	if err == nil {
		return nil
	}
	why := strings.TrimSpace(string(out))
	if why == "" {
		why = err.Error()
	}
	return refuse("bubblewrap is installed but cannot create a sandbox here (%s). This usually means unprivileged user namespaces are turned off, which Ubuntu 24.04 and later do by default. %s.", why, bubblewrapFix)
}

// bubblewrapFix leads with the app: installed from the .deb, it runs under its own AppArmor profile,
// which can start these sandboxes. "Linux setup" in docs/daemon.md covers starting them from a terminal.
const bubblewrapFix = "Run Control Rod from the app installed from the .deb, which can start these sandboxes. To start them from a terminal too, see \"Linux setup\" in docs/daemon.md"

// HostNeed is one program a sandbox needs, with the fix when it is missing.
type HostNeed struct {
	Program string
	Fix     string
}

// PreflightError refuses a run before anything starts, with one plain sentence and the fix (ADR
// 0021 preflight; plan task 6.3). It never leads to an unsandboxed run.
type PreflightError struct{ Reason string }

func (e *PreflightError) Error() string { return e.Reason }

func refuse(format string, a ...any) error { return &PreflightError{Reason: fmt.Sprintf(format, a...)} }

// Preflight is PreflightSwitches for a caller that does not carry switches to a launch: a Codex
// that needs a feature switched off is refused.
func Preflight(ctx context.Context, rt string, run CommandRunner, lookPath func(string) (string, error),
	codexFeatures CodexFeatureLister, managedCodexConfig []string) error {
	off, err := PreflightSwitches(ctx, rt, run, lookPath, codexFeatures, managedCodexConfig)
	if err == nil && len(off) > 0 {
		return refuse("This Codex version turns on %s, which Control Rod has not qualified.", strings.Join(off, ", "))
	}
	return err
}

// PreflightSwitches checks that this host can run rt under its sandbox (PreflightHost), and then,
// by running the CLI, that it is signed in and, for Codex, that every feature the installed version
// leaves on is one Control Rod has qualified or one Codex reports off once switched off. Those are
// returned: every launch of the artifact this preflight checked must switch them off too
// (RuntimeStatus.SwitchedOff, Workspace.CodexSwitchedOff). It runs with the scheduled probe, which
// already runs the CLI to read its version; before each launch only PreflightHost runs, so nothing
// executes a CLI that has not yet been checked against its pin.
func PreflightSwitches(ctx context.Context, rt string, run CommandRunner, lookPath func(string) (string, error),
	codexFeatures CodexFeatureLister, managedCodexConfig []string) ([]string, error) {
	if err := PreflightHost(rt, lookPath, managedCodexConfig); err != nil {
		return nil, err
	}
	if a, ok := AdapterFor(rt); ok && a.SandboxRequired() {
		if err := sandboxCheck(lookPath); err != nil {
			return nil, err
		}
	}
	// Bounded like the probe's own commands, so a hung CLI makes its runtime unavailable rather than
	// holding the daemon's start.
	ctx, cancel := context.WithTimeout(ctx, probeTimeout)
	defer cancel()
	a, ok := AdapterFor(rt)
	if !ok {
		return nil, nil
	}
	if c, ok := a.(codexFeaturePreflight); ok {
		return c.withFeatures(codexFeatures).PreflightSwitches(ctx, run)
	}
	if p, ok := a.(CLIPreflight); ok {
		return nil, p.PreflightCLI(ctx, run)
	}
	return nil, nil
}

// PreflightHost checks what the sandbox needs without running the CLI: the programs it needs are on
// the agent's PATH, and for Codex no managed configuration sets sandbox_mode.
func PreflightHost(rt string, lookPath func(string) (string, error), managedCodexConfig []string) error {
	if a, ok := AdapterFor(rt); ok && !a.SandboxRequired() {
		return nil
	}
	if a, ok := AdapterFor(rt); ok {
		if err := confinementRefusal(a); err != nil {
			return err
		}
	}
	if err := platformCheck(); err != nil {
		return refuse("%s", err.Error())
	}
	for _, need := range HostNeeds(rt) {
		if _, err := lookPath(need.Program); err != nil {
			return refuse("%s's sandbox needs %s, which is not installed here. %s.", hostLabel(rt), need.Program, need.Fix)
		}
	}
	if a, ok := AdapterFor(rt); ok {
		if c, ok := a.(ManagedConfigChecker); ok {
			return c.CheckManagedConfig(managedCodexConfig)
		}
	}
	return nil
}

func managedConfigRefusal(files []string) error {
	for _, f := range files {
		key, err := managedWidening(f)
		if err != nil {
			return refuse("%s cannot be read as TOML (%v), so Control Rod cannot tell whether it loosens the sandbox. Fix or remove it.", f, err)
		}
		if key != "" {
			return refuse("%s sets %s, which can loosen the sandbox of every Codex run and which a run cannot override. Remove it.", f, key)
		}
	}
	return nil
}

// ManagedCodexConfig lists where an administrator's Codex configuration can set sandbox_mode outside
// the user's own config.toml, which every run ignores: every TOML file in /etc/codex.
func ManagedCodexConfig() []string {
	files, _ := filepath.Glob("/etc/codex/*.toml")
	return append([]string{"/etc/codex/managed_config.toml", "/etc/codex/config.toml", "/etc/codex/requirements.toml"}, files...)
}

// widening are the Codex configuration keys that can loosen what an agent action reaches when set in
// a managed file, which a run cannot ignore: the sandbox mode (which makes Codex drop the permission
// profile), permissions, approvals, web search, features, tools, MCP servers, the command
// environment, and profiles that can carry any of them.
var widening = map[string]bool{
	"sandbox_mode": true, "sandbox_workspace_write": true, "default_permissions": true, "permissions": true,
	"approval_policy": true, "web_search": true, "tools": true, "features": true, "mcp_servers": true,
	"shell_environment_policy": true, "profiles": true, "profile": true,
	// A notification command runs outside the sandbox when a turn ends, whatever the hooks feature.
	"notify": true,
}

// managedWidening parses a managed Codex file as TOML and returns the first key, at any depth, that
// could loosen the run's sandbox (keys as TOML decodes them, so no quoting or escaping slips past),
// "" when there is none, or an error when the file exists but cannot be read or parsed.
func managedWidening(path string) (string, error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	var doc map[string]any
	if _, err := toml.Decode(string(b), &doc); err != nil {
		return "", err
	}
	var find func(value any, at string) string
	find = func(value any, at string) string {
		switch v := value.(type) {
		case map[string]any:
			keys := make([]string, 0, len(v))
			for k := range v {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			for _, k := range keys {
				if widening[k] {
					return at + k
				}
				if f := find(v[k], at+k+"."); f != "" {
					return f
				}
			}
		case []map[string]any:
			for _, t := range v {
				if f := find(t, at); f != "" {
					return f
				}
			}
		case []any:
			for _, t := range v {
				if f := find(t, at); f != "" {
					return f
				}
			}
		}
		return ""
	}
	return find(doc, ""), nil
}

// unqualifiedCodexFeatures reads `codex features list` output (name, stage, effective state) and
// returns every feature left on that is neither qualified as safe nor switched off by Control Rod.
func unqualifiedCodexFeatures(list string) []string {
	safe := map[string]bool{}
	for _, f := range CodexSafeFeatures {
		safe[f] = true
	}
	var extra []string
	rows := 0
	for _, line := range strings.Split(list, "\n") {
		f := strings.Fields(line)
		if len(f) == 0 {
			continue
		}
		if s := f[len(f)-1]; len(f) >= 3 && (s == "true" || s == "false") {
			rows++
		} else {
			// A line that is not a feature row means the format changed: nothing can be concluded.
			return []string{"(unreadable feature list: " + strings.Join(f, " ") + ")"}
		}
		// A removed feature no longer exists in this version, whatever state it reports.
		if len(f) < 3 || f[len(f)-1] != "true" || f[1] == "removed" {
			continue
		}
		if !safe[f[0]] {
			extra = append(extra, f[0])
		}
	}
	if rows == 0 {
		return []string{"(an empty feature list)"}
	}
	sort.Strings(extra)
	return extra
}

// CodexFeatureLister lists Codex's features as a run sees them, with off switched off as well as
// CodexDisabledFeatures.
type CodexFeatureLister func(ctx context.Context, off []string) (string, error)

// CodexEffectiveFeatures lists Codex's features as a run sees them: Control Rod's switches applied
// and no user configuration (a run ignores it), so only defaults and managed settings count.
func CodexEffectiveFeatures(ctx context.Context, off []string) (string, error) {
	tmp, err := os.MkdirTemp("", "controlrod-codex-features-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(tmp)
	args := []string{"features", "list"}
	for _, f := range append(slices.Clone(CodexDisabledFeatures), off...) {
		args = append(args, "--disable", f)
	}
	// Binary() is the PATH name. For Codex it is the same string as the runtime id.
	// Resolve and hash again here, as before: this runs with the daemon's own permissions, so it
	// runs only an executable the resolver accepts now, and only if it is the one the probe found.
	a, ok, err := preflightArtifact(ctx, codexAdapter{}.Binary())
	if !ok {
		a, err = resolveArtifact(codexAdapter{}.Binary())
	}
	if err != nil {
		return "", err
	}
	c, cancel := context.WithTimeout(ctx, probeTimeout)
	defer cancel()
	cmd := exec.CommandContext(c, a.Path, args...)
	cmd.Env = withEnv(append(AgentEnv(os.Environ()), a.Env...), "CODEX_HOME="+tmp)
	// As for every probe: a helper holding the output pipe never keeps this past its timeout.
	cmd.WaitDelay = probeWaitDelay
	out, err := cmd.Output()
	if err != nil {
		return "", err
	}
	return string(out), nil
}

// LookPathAgent finds a program on the PATH an agent CLI receives (AgentEnv), not the daemon's own.
func LookPathAgent(name string) (string, error) {
	path := ""
	for _, kv := range AgentEnv(os.Environ()) {
		if v, ok := strings.CutPrefix(kv, "PATH="); ok {
			path = v
		}
	}
	for _, dir := range filepath.SplitList(path) {
		if dir == "" {
			continue
		}
		p := filepath.Join(dir, name)
		if fi, err := os.Stat(p); err == nil && !fi.IsDir() && fi.Mode()&0o111 != 0 {
			return p, nil
		}
	}
	return "", fmt.Errorf("%s is not on the agent PATH", name)
}
