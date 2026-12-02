package runner

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"
)

// opencodeAdapter runs OpenCode CLI pinned to OpenCode Go's curated open-weight models through
// Control Rod's Seatbelt bridge (change record opencode-go-seat). OpenCode has no native OS
// sandbox and supports dozens of providers, so the daemon starts its hidden `opencode-bridge`
// command instead:
//
//   - OpenCode runs under a macOS Seatbelt profile denying ~ and all policy-denied paths, denying
//     Keychain/desktop escalation tools, restricting writes to RunHome + the role's allowed targets
//     (workspace for author/intake; verdict files + scratch/evidence for pre-check), and allowing
//     outbound network only through a local CONNECT proxy pinned to opencode.ai:443.
//   - A per-run read-only OPENCODE_CONFIG locks enabled_providers to ["opencode-go"], pins the
//     registered open-weight model, disables MCP/sharing/autoupdate, and sets role permissions.
//   - ModelAllowed refuses any Anthropic, OpenAI, Google, xAI, or unregistered model, keeping
//     OpenCode Go's vendor family ("OpenCode-Go") strictly independent under ADR 0024.
type opencodeAdapter struct{ sandboxedBase }

func (opencodeAdapter) LoginDir(home string, getenv func(string) string) string {
	if v := strings.TrimSpace(getenv("XDG_DATA_HOME")); v != "" {
		return filepath.Join(v, "opencode")
	}
	return filepath.Join(home, ".local", "share", "opencode")
}

func (opencodeAdapter) LoginWritableFiles() []string { return nil }
func (opencodeAdapter) LoginSessionDirs() []string   { return []string{"storage", "sessions", "logs"} }

// MacOSOnly: Seatbelt profiles are macOS-only.
func (opencodeAdapter) MacOSOnly() {}

// ConfinementGap is empty on macOS; elsewhere OpenCode stays listed and is never started.
func (opencodeAdapter) ConfinementGap() string {
	if runtime.GOOS == "darwin" {
		return ""
	}
	return "Control Rod fences OpenCode Go with macOS Seatbelt profiles and an isolated OPENCODE_CONFIG; on this platform it has no outer sandbox for OpenCode, so OpenCode is not started here."
}

func (opencodeAdapter) ID() string                  { return RuntimeOpenCode }
func (opencodeAdapter) Binary() string              { return "opencode" }
func (opencodeAdapter) DisplayName() string         { return "OpenCode Go" }
func (opencodeAdapter) Family() string              { return "OpenCode-Go" }
func (opencodeAdapter) AuthorLaunchQualified() bool { return runtime.GOOS == "darwin" }
func (opencodeAdapter) ListOnSubscriptions() bool   { return true }

func (opencodeAdapter) Providers() []string {
	return []string{"opencode", "opencode-go"}
}

func (a opencodeAdapter) Available(lookPath func(string) (string, error), _ func(string) string) bool {
	return availableBinary(a, lookPath)
}

func (opencodeAdapter) Capabilities() Capabilities {
	return Capabilities{
		Roles:            []string{"author", "pre-check", "intake"},
		OutputFormat:     "opencode-bridge",
		ToolAllowlist:    true,
		NativeSandbox:    "none",
		NetworkHostLimit: true,
		MultiVendor:      false,
		ConfigIsolation:  []string{"opencode-bridge", "OPENCODE_CONFIG", "XDG_CONFIG_HOME", "HOME", "seatbelt"},
	}
}

func opencodeQualifiedVersion(v string) bool {
	ok, _ := agentVersionAtLeast(v, opencodeTestedVersion)
	return ok
}

func opencodeVersionReason(v string) string {
	if agyVersionRE.FindStringSubmatch(v) == nil {
		return fmt.Sprintf("Control Rod could not read a version from %s (%q), so it is not seated.", "OpenCode Go", v)
	}
	return fmt.Sprintf("OpenCode %q is installed, but it is older than %s, the first version Control Rod can fence. Update OpenCode.", v, opencodeTestedVersion)
}

// opencodeGoSignedIn checks `opencode auth list` output for an OpenCode Go (or OpenCode Console)
// credential entry. Control Rod never reads auth.json or opencode.db directly (ADR 0021).
func opencodeGoSignedIn(out string) bool {
	lower := strings.ToLower(out)
	if strings.Contains(lower, "not authenticated") || strings.Contains(lower, "no credentials") {
		return false
	}
	for _, line := range strings.Split(lower, "\n") {
		trim := strings.TrimSpace(line)
		if trim == "" {
			continue
		}
		if strings.Contains(trim, "opencode-go") || strings.Contains(trim, "opencode go") {
			return true
		}
	}
	return false
}

// opencodeGoModels filters `opencode models` output to the registered OpenCode Go open-weight models.
func opencodeGoModels(out string) []string {
	var ms []string
	for _, line := range strings.Split(out, "\n") {
		tok := strings.TrimSpace(line)
		if tok == "" {
			continue
		}
		// Strip optional bullet or trailing description columns.
		tok = strings.TrimLeft(tok, "*-• ")
		if idx := strings.IndexAny(tok, " \t"); idx > 0 {
			tok = tok[:idx]
		}
		if opencodeGoModelAllowed(tok) && !slices.Contains(ms, tok) {
			ms = append(ms, tok)
		}
	}
	return ms
}

// opencodeGoModelAllowed reports whether m is a registered OpenCode Go open-weight model in
// models.json. Any Anthropic, OpenAI, Google, xAI, or unregistered model is refused.
func opencodeGoModelAllowed(m string) bool {
	m = strings.TrimSpace(m)
	if m == "" {
		return false
	}
	reg, err := DefaultModels()
	if err != nil {
		return false
	}
	for _, entry := range reg.Models {
		if entry.Harness != RuntimeOpenCode {
			continue
		}
		if entry.ID == m || slices.Contains(entry.Names, m) {
			return true
		}
	}
	return false
}

func (opencodeAdapter) ModelAllowed(m string) bool { return opencodeGoModelAllowed(m) }

// ExitStatusUntrusted: the bridge reports the turn in its result line; a run without one fails.
func (opencodeAdapter) ExitStatusUntrusted() bool { return true }

// SelfConfinedChecker: an OpenCode checker runs under its own Seatbelt profile inside
// opencode-bridge (Seatbelt profiles do not nest), with writes restricted to the verdict files
// and scratch/evidence.
func (opencodeAdapter) SelfConfinedChecker() bool { return true }

func (a opencodeAdapter) Probe(ctx context.Context, _ string, run CommandRunner) RuntimeStatus {
	return probeInstalled(ctx, a.ID(), a.Binary(), run, func(call func(args ...string) (string, int, error), st *RuntimeStatus) bool {
		out, code, err := call("auth", "list")
		st.LoginChecked = err == nil && code == 0
		if err != nil || code != 0 || !opencodeGoSignedIn(out) {
			st.Reason = "opencode is installed but OpenCode Go is not signed in. Sign in yourself by running `opencode auth login` (choose OpenCode Go); Control Rod never does."
			return true
		}
		if mOut, mCode, mErr := call("models", "opencode-go"); mErr == nil && mCode == 0 {
			st.Models = opencodeGoModels(mOut)
		}
		if !opencodeQualifiedVersion(st.Version) {
			st.Reason = opencodeVersionReason(st.Version)
			return true
		}
		if _, newer := agentVersionAtLeast(st.Version, opencodeTestedVersion); newer {
			st.Note = newerThanTestedNote("OpenCode Go", st.Version, opencodeTestedVersion)
		}
		return false
	})
}

func (opencodeAdapter) PreflightCLI(ctx context.Context, run CommandRunner) error {
	if _, err := os.Stat("/usr/bin/sandbox-exec"); err != nil {
		return refuse("Seatbelt (sandbox-exec) is not available, so OpenCode Go cannot be fenced.")
	}
	if out, code, err := run(ctx, opencodeAdapter{}.Binary(), "--version"); err != nil || code != 0 || !opencodeQualifiedVersion(firstLine(out)) {
		return refuse("%s", opencodeVersionReason(firstLine(out)))
	}
	if out, code, err := run(ctx, opencodeAdapter{}.Binary(), "auth", "list"); err != nil || code != 0 || !opencodeGoSignedIn(out) {
		return refuse("OpenCode Go is not signed in. Run `opencode auth login` and connect OpenCode Go; Control Rod never signs in for you.")
	}
	return nil
}

func (a opencodeAdapter) Command(run Run, ws *Workspace, p *SandboxPolicy, at SandboxPaths) (*exec.Cmd, error) {
	cfg, err := opencodeBridgeFor(run, ws, p, at)
	if err != nil {
		return nil, err
	}
	self, err := os.Executable()
	if err != nil {
		return nil, fmt.Errorf("the daemon cannot find its own program to start the OpenCode bridge: %w", err)
	}
	if real, err := filepath.EvalSymlinks(self); err == nil {
		self = real
	}
	raw, err := json.Marshal(cfg)
	if err != nil {
		return nil, err
	}
	prompt := Prompt
	if ws.Checker {
		prompt = CheckerPrompt
	}
	// The opencode argv after "--" starts with the bare name; launch by digest puts the verified
	// path there (VerifiedLaunch.Apply), and the bridge refuses a non-absolute path.
	args := []string{
		opencodeBridgeCommand,
		opencodeBridgeConfigFlag + base64.StdEncoding.EncodeToString(raw),
		"--",
		a.Binary(), "run", "--format", "json", "--model", cfg.Model, prompt,
	}
	return exec.Command(self, args...), nil
}

func opencodeBridgeFor(run Run, ws *Workspace, p *SandboxPolicy, at SandboxPaths) (*opencodeBridgeConfig, error) {
	if p == nil {
		return nil, errors.New("sandbox policy required")
	}
	if ws == nil {
		return nil, errors.New("OpenCode Go needs a workspace")
	}
	if ws.Checkout != nil {
		return nil, refuse("OpenCode Go cannot work in a repository checkout yet: its commands are fenced to the workspace folder, and a checkout's history lives outside it. It can check work and do tasks that need no checkout.")
	}
	if len(p.AllowedHosts) > 0 || NeedsNetwork(ws) {
		return nil, refuse("OpenCode Go's commands run with no network here, so it cannot run a role that needs network.")
	}
	for _, t := range []string{"command", "read", "edit", "write", "search"} {
		if !slices.Contains(p.EnabledTools, t) {
			return nil, fmt.Errorf("OpenCode Go cannot run without its %s tool, so it cannot run under this policy", t)
		}
	}
	model := RequestedModel(run)
	if model == "" {
		model = opencodeDefaultModel
	}
	if !opencodeGoModelAllowed(model) {
		return nil, refuse("OpenCode Go runs here only on registered OpenCode Go open-weight models, so its work counts as OpenCode-Go; %q is not allowed.", model)
	}
	dir, err := canonicalPath(ws.Dir)
	if err != nil {
		return nil, fmt.Errorf("the workspace cannot be resolved (%v), so OpenCode Go cannot be fenced", err)
	}
	denied, err := p.DeniedChecked(at)
	if err != nil {
		return nil, err
	}
	var deny []string
	for _, d := range denied {
		c, err := canonicalPath(d)
		if err != nil {
			return nil, fmt.Errorf("cannot resolve %s (%v), so OpenCode Go cannot be fenced", d, err)
		}
		if within(c, dir) {
			continue
		}
		deny = append(deny, c)
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return nil, errors.New("the home folder cannot be resolved, so OpenCode's login cannot be found")
	}
	authDir, err := canonicalPath(opencodeAdapter{}.LoginDir(home, os.Getenv))
	if err != nil {
		return nil, err
	}
	if within(dir, authDir) || within(authDir, dir) {
		return nil, refuse("The workspace and OpenCode's login folder %s overlap, so the login could not be kept from the run.", authDir)
	}
	logins, err := (&SandboxPolicy{}).DeniedChecked(SandboxPaths{Logins: []string{authDir}})
	if err != nil {
		return nil, err
	}
	for _, l := range logins {
		if within(dir, l) || within(l, dir) {
			return nil, refuse("OpenCode's login links to %s, which overlaps the workspace, so the login could not be kept from the run.", l)
		}
		if !slices.ContainsFunc(deny, func(d string) bool { return within(l, d) }) {
			deny = append(deny, l)
		}
	}
	for _, name := range opencodeAuthReadFiles {
		real, err := filepath.EvalSymlinks(filepath.Join(authDir, name))
		if err == nil && !within(real, authDir) {
			return nil, refuse("OpenCode's %s links outside its login folder (%s). Control Rod fences only a login kept in one folder; move the file into %s to run OpenCode Go.", name, real, authDir)
		}
	}
	slices.Sort(deny)
	deny = slices.Compact(deny)

	hits, err := upwardInstructionHits(dir)
	if err != nil {
		return nil, err
	}
	var loaded []string
	for _, h := range hits {
		if !slices.ContainsFunc(deny, func(d string) bool { return within(h, d) }) {
			loaded = append(loaded, h)
		}
	}
	if len(loaded) > 0 {
		return nil, refuse("OpenCode Go would load configuration from %s. Remove it to run OpenCode Go.", strings.Join(loaded, ", "))
	}

	var prefixes []string
	for _, tmp := range []string{"/var/tmp", os.TempDir()} {
		c, err := canonicalPath(tmp)
		if err != nil || !safePrefix.MatchString(c) {
			return nil, fmt.Errorf("the temporary folder %s cannot be fenced for OpenCode Go (%v)", tmp, err)
		}
		if !slices.Contains(prefixes, c+"/controlrod-") {
			prefixes = append(prefixes, c+"/controlrod-")
		}
	}
	hosts := authorEgressHosts(RuntimeOpenCode, p)
	if len(hosts) == 0 {
		hosts = []string{"opencode.ai:443"}
	}
	cfg := &opencodeBridgeConfig{
		Workspace:      dir,
		AuthDir:        authDir,
		Denied:         deny,
		DeniedPrefixes: prefixes,
		Hosts:          hosts,
		Model:          model,
		Checker:        ws.Checker,
	}
	if ws.Checker {
		files, evidence, err := checkerWriteTargets(ws)
		if err != nil {
			return nil, err
		}
		for _, f := range files {
			c, err := canonicalPath(f)
			if err != nil {
				return nil, err
			}
			cfg.WriteFiles = append(cfg.WriteFiles, c)
		}
		c, err := canonicalPath(evidence)
		if err != nil {
			return nil, err
		}
		cfg.WriteDirs = []string{c}
	} else {
		cfg.WriteDirs = []string{dir}
	}
	runHome, err := makeOpenCodeRunHome(dir)
	if err != nil {
		return nil, fmt.Errorf("prepare OpenCode's run home: %w", err)
	}
	ws.RunHome = runHome
	cfg.RunHome = runHome
	return cfg, nil
}

func makeOpenCodeRunHome(dir string) (string, error) {
	home := dir + ".home"
	if err := os.RemoveAll(home); err != nil {
		return "", err
	}
	for _, sub := range []string{"", "config", "cache", "state", "tmp"} {
		if err := os.MkdirAll(filepath.Join(home, sub), 0o700); err != nil {
			return "", err
		}
	}
	return home, nil
}

func (opencodeAdapter) LaunchInfo(run Run, _ *Workspace, p *SandboxPolicy) Launch {
	l := baseLaunch(run)
	l.Sandbox = sandboxLabel(p)
	if p != nil {
		l.AllowedTools = slices.Clone(p.EnabledTools)
	}
	return l
}

// ---- OpenCode JSON stream parsing ----

type opencodeStreamEvent struct {
	Bridge string `json:"opencode_bridge"`
	OK     bool   `json:"ok"`
	Reason string `json:"reason"`
	Model  string `json:"model"`
	Type   string `json:"type"`
	Error  any    `json:"error"`
	Part   struct {
		Type   string `json:"type"`
		Text   string `json:"text"`
		Tool   string `json:"tool"`
		Model  string `json:"model"`
		Reason string `json:"reason"`
	} `json:"part"`
}

func parseOpenCodeLine(line string) (opencodeStreamEvent, bool) {
	trim := strings.TrimSpace(line)
	if !strings.HasPrefix(trim, "{") {
		return opencodeStreamEvent{}, false
	}
	var ev opencodeStreamEvent
	if json.Unmarshal([]byte(trim), &ev) != nil {
		return opencodeStreamEvent{}, false
	}
	return ev, true
}

func opencodeStreamModel(line string) string {
	ev, ok := parseOpenCodeLine(line)
	if !ok {
		return ""
	}
	m := strings.TrimSpace(ev.Model)
	if m == "" {
		m = strings.TrimSpace(ev.Part.Model)
	}
	if m == "" {
		return ""
	}
	m = modelChars.ReplaceAllString(m, "")
	if len(m) > 200 {
		m = m[:200]
	}
	return m
}

func opencodeStreamError(line string) string {
	ev, ok := parseOpenCodeLine(line)
	if !ok {
		return ""
	}
	if ev.Type == "error" {
		if s, ok := ev.Error.(string); ok && strings.TrimSpace(s) != "" {
			return strings.TrimSpace(s)
		}
		if m, ok := ev.Error.(map[string]any); ok {
			if msg, _ := m["message"].(string); strings.TrimSpace(msg) != "" {
				return strings.TrimSpace(msg)
			}
			if data, ok := m["data"].(map[string]any); ok {
				if msg, _ := data["message"].(string); strings.TrimSpace(msg) != "" {
					return strings.TrimSpace(msg)
				}
			}
		}
		return "opencode reported an error"
	}
	return ""
}

func opencodeStreamFinished(line string) bool {
	ev, ok := parseOpenCodeLine(line)
	if !ok {
		return false
	}
	return ev.Type == "step_finish" || ev.Type == "result" || ev.Type == "turn.completed"
}

func (opencodeAdapter) StreamModel(line string) string {
	return opencodeStreamModel(line)
}

func (opencodeAdapter) StreamLabel(line string) string {
	ev, ok := parseOpenCodeLine(line)
	if !ok {
		return ""
	}
	if ev.Bridge == "result" {
		return "Finishing"
	}
	switch ev.Type {
	case "tool_use":
		if ev.Part.Tool != "" {
			return "tool:" + ev.Part.Tool
		}
		return "tool"
	case "step_finish":
		return "step_finish"
	case "error":
		return "error"
	}
	return ""
}

func (opencodeAdapter) TurnEnd(line string) (ended, failed bool) {
	ev, ok := parseOpenCodeLine(line)
	if !ok {
		return false, false
	}
	if ev.Bridge == "result" {
		return true, !ev.OK
	}
	return false, false
}

func (opencodeAdapter) Normalize(line string, now time.Time) []Event {
	ev, ok := parseOpenCodeLine(line)
	if !ok {
		return nil
	}
	at := now.UTC().Format(time.RFC3339Nano)
	if ev.Bridge == "result" {
		if !ev.OK {
			why := ev.Reason
			if why == "" {
				why = "OpenCode Go stopped before finishing"
			}
			return []Event{{Kind: EvError, At: at, Text: clipText(why)}}
		}
		return nil
	}
	switch ev.Type {
	case "text":
		if strings.TrimSpace(ev.Part.Text) != "" {
			return []Event{{Kind: EvMessage, At: at, Text: clipText(ev.Part.Text)}}
		}
	case "tool_use":
		return []Event{{Kind: EvToolStart, At: at, Tool: token(ev.Part.Tool, 60)}}
	case "error":
		return []Event{{Kind: EvError, At: at, Text: clipText(opencodeStreamError(line))}}
	}
	return nil
}
