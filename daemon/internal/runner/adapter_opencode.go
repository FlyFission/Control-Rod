package runner

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// opencodeAdapter runs OpenCode through Control Rod's OpenCode bridge (change record
// opencode-seat; see opencode_bridge.go for the fence). It is the council's open-model seat: it
// runs only providers and models outside the vendors that have their own seats, so its work is
// never counted as theirs.
type opencodeAdapter struct{ sandboxedBase }

// ConfinementGap is empty where the bridge's fence exists (macOS and Linux, as for Grok).
func (opencodeAdapter) ConfinementGap() string {
	if grokFencedHere() {
		return ""
	}
	return "Control Rod fences OpenCode on macOS and Linux only; on this platform it has no fence for OpenCode's tools, so OpenCode is not started here."
}

func (opencodeAdapter) ID() string                  { return RuntimeOpenCode }
func (opencodeAdapter) Binary() string              { return "opencode" }
func (opencodeAdapter) DisplayName() string         { return "OpenCode" }
func (opencodeAdapter) Family() string              { return "OpenCode" }
func (opencodeAdapter) AuthorLaunchQualified() bool { return grokFencedHere() }
func (opencodeAdapter) ListOnSubscriptions() bool   { return true }

func (opencodeAdapter) Providers() []string {
	return []string{"opencode"}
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
		MultiVendor:      true,
		ConfigIsolation:  []string{"opencode-bridge", "OPENCODE_CONFIG_CONTENT", "XDG_CONFIG_HOME", "HOME", "OPENCODE_PURE"},
	}
}

// opencodeTestedVersion is the build the bridge was measured with: its config keys, its JSON stream
// and its MCP tool names. It and every newer build are seated; a newer build that changed the
// stream or the tool names fails its run closed (a tool the bridge does not know stops the run).
const opencodeTestedVersion = "1.19.6"

func opencodeQualifiedVersion(v string) bool {
	ok, _ := agentVersionAtLeast(v, opencodeTestedVersion)
	return ok
}

func opencodeVersionReason(v string) string {
	if agyVersionRE.FindStringSubmatch(v) == nil {
		return fmt.Sprintf("Control Rod could not read a version from OpenCode (%q), so it is not seated.", v)
	}
	return fmt.Sprintf("OpenCode %q is installed, but it is older than %s, the first version Control Rod can fence. Press Update in Agent updates (top right of the app), or run `opencode upgrade`.", v, opencodeTestedVersion)
}

// opencodeModels keeps the "provider/model" lines `opencode models` prints that a seat may run.
func opencodeModels(out string) []string {
	var ms []string
	for _, line := range strings.Split(out, "\n") {
		m := strings.TrimSpace(line)
		// A provider the person's own settings call "local" is not the named model server's.
		if p, ok := opencodeModel(m); ok && p != opencodeLocalProvider && !slices.Contains(ms, m) {
			ms = append(ms, m)
		}
	}
	return ms
}

func (a opencodeAdapter) Probe(ctx context.Context, _ string, run CommandRunner) RuntimeStatus {
	return probeInstalled(ctx, a.ID(), a.Binary(), run, func(call func(args ...string) (string, int, error), st *RuntimeStatus) bool {
		if !opencodeQualifiedVersion(st.Version) {
			st.Reason = opencodeVersionReason(st.Version)
			return true
		}
		// OpenCode Zen's free models need no sign-in, so a seat is ready without one; a model that
		// needs a login the user has not made fails its run with OpenCode's own words.
		out, code, err := call("models")
		st.LoginChecked = err == nil && code == 0
		st.Models = append(opencodeModels(out), localSeatModels(ctx, os.Getenv)...)
		if _, newer := agentVersionAtLeast(st.Version, opencodeTestedVersion); newer {
			st.Note = newerThanTestedNote("OpenCode", st.Version, opencodeTestedVersion)
		}
		return false
	})
}

func (opencodeAdapter) PreflightCLI(ctx context.Context, run CommandRunner) error {
	if err := grokFenceCheck(); err != nil {
		return refuse("%s", strings.ReplaceAll(err.Error(), "Grok CLI", "OpenCode"))
	}
	if out, code, err := run(ctx, opencodeAdapter{}.Binary(), "--version"); err != nil || code != 0 || !opencodeQualifiedVersion(firstLine(out)) {
		return refuse("%s", opencodeVersionReason(firstLine(out)))
	}
	return nil
}

// opencodeDefaultModel is the model a seat with no model chosen runs: OpenCode Zen's free model,
// listed by `opencode models` in 1.19.6, so a new seat runs with no paid provider and no choice.
const opencodeDefaultModel = "opencode/big-pickle"

func (opencodeAdapter) ModelAllowed(m string) bool {
	_, ok := opencodeModel(m)
	if ok {
		return true
	}
	// OpenCode's stream names the model without its provider; judge the name alone.
	return !strings.Contains(m, "/") && m != "" && !opencodeVendorModel(m)
}

// ExitStatusUntrusted: the bridge reports the turn in its result line, and a run without one fails.
func (opencodeAdapter) ExitStatusUntrusted() bool { return true }

// SelfConfinedChecker: as for Grok, the bridge starts OpenCode and each command under fences of
// their own, which do not nest inside the outer checker mount; the before-and-after hashes stay.
func (opencodeAdapter) SelfConfinedChecker() bool { return true }

func (opencodeAdapter) LoginDir(home string, getenv func(string) string) string {
	return opencodeDataDir(home, getenv)
}
func (opencodeAdapter) LoginWritableFiles() []string { return nil }
func (opencodeAdapter) LoginSessionDirs() []string   { return []string{"storage", "log", "snapshot"} }

func opencodeDataDir(home string, getenv func(string) string) string {
	if v := getenv("XDG_DATA_HOME"); filepath.IsAbs(v) {
		return filepath.Join(v, "opencode")
	}
	return filepath.Join(home, ".local", "share", "opencode")
}

func opencodeCacheDir(home string, getenv func(string) string) string {
	if v := getenv("XDG_CACHE_HOME"); filepath.IsAbs(v) {
		return filepath.Join(v, "opencode")
	}
	return filepath.Join(home, ".cache", "opencode")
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
	// As for Grok: launch by digest puts the verified opencode path just after "--".
	args := append([]string{opencodeBridgeCommand, grokBridgeConfigFlag + base64.StdEncoding.EncodeToString(raw), "--", a.Binary()}, opencodeRunArgs...)
	return exec.Command(self, args...), nil
}

// opencodeBridgeFor checks the run against what the bridge can fence and returns its settings. It
// makes the run home.
func opencodeBridgeFor(run Run, ws *Workspace, p *SandboxPolicy, at SandboxPaths) (*opencodeBridgeConfig, error) {
	if p == nil {
		return nil, errors.New("sandbox policy required")
	}
	if ws == nil {
		return nil, errors.New("OpenCode needs a workspace")
	}
	if len(p.AllowedHosts) > 0 || NeedsNetwork(ws) {
		return nil, refuse("OpenCode's commands run with no network here, so it cannot run a role that needs network.")
	}
	for _, t := range []string{"command", "read", "edit", "write"} {
		if !slices.Contains(p.EnabledTools, t) {
			return nil, fmt.Errorf("OpenCode cannot run without its %s tool, so it cannot run under this policy", t)
		}
	}
	model := RequestedModel(run)
	if model == "" {
		model = opencodeDefaultModel
	}
	provider, ok := opencodeModel(model)
	if !ok {
		return nil, refuse("OpenCode runs here only on open models through providers like OpenCode Zen, Z.ai, DeepSeek, Moonshot or OpenRouter, or on your own model server as local/NAME; %q is not one. Claude, GPT, Gemini and Grok models have their own seats.", model)
	}
	var server *modelServer
	if provider == opencodeLocalProvider {
		if ws.Checker {
			return nil, refuse("A local model can write work here, but it cannot be the independent check.")
		}
		s, err := namedModelServer(os.Getenv)
		if errors.Is(err, errNoModelServer) {
			return nil, refuse("No model server is named for %q. Put its address in chat.json as \"server\", or in %s, such as http://127.0.0.1:8000.", model, localModelURLEnv)
		} else if err != nil {
			return nil, refuse("%q cannot run: %v.", model, err)
		}
		server = &s
	}
	dir, err := canonicalPath(ws.Dir)
	if err != nil {
		return nil, fmt.Errorf("the workspace cannot be resolved (%v), so OpenCode cannot be fenced", err)
	}
	denied, err := p.DeniedChecked(at)
	if err != nil {
		return nil, err
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return nil, errors.New("the home folder cannot be resolved, so OpenCode's login cannot be found")
	}
	var deny []string
	for _, d := range denied {
		c, err := canonicalPath(d)
		if err != nil {
			return nil, fmt.Errorf("cannot resolve %s (%v), so OpenCode cannot be fenced", d, err)
		}
		if !within(c, dir) {
			deny = append(deny, c)
		}
	}
	// OpenCode's data folder holds its login and its cache folder its provider packages: only the
	// OpenCode process reads them, so both are denied to commands wherever they live, with every
	// link target inside them.
	var own []string
	for _, d := range []string{opencodeDataDir(home, os.Getenv), opencodeCacheDir(home, os.Getenv)} {
		c, err := canonicalPath(d)
		if err != nil {
			return nil, err
		}
		if within(dir, c) || within(c, dir) {
			return nil, refuse("The workspace and OpenCode's folder %s overlap, so its login could not be kept from the run.", c)
		}
		own = append(own, c)
	}
	links, err := (&SandboxPolicy{}).DeniedChecked(SandboxPaths{Logins: own})
	if err != nil {
		return nil, err
	}
	for _, l := range append(slices.Clone(own), links...) {
		if within(dir, l) || within(l, dir) {
			return nil, refuse("OpenCode's folders link to %s, which overlaps the workspace, so its login could not be kept from the run.", l)
		}
		if !slices.ContainsFunc(deny, func(d string) bool { return within(l, d) }) {
			deny = append(deny, l)
		}
	}
	if real, err := filepath.EvalSymlinks(filepath.Join(own[0], "auth.json")); err == nil && !within(real, own[0]) {
		return nil, refuse("OpenCode's auth.json links outside its folder (%s). Control Rod fences only a login kept in one folder; move the file into %s to run OpenCode.", real, own[0])
	}
	slices.Sort(deny)
	deny = slices.Compact(deny)
	hits, err := upwardInstructionHits(dir)
	if err != nil {
		return nil, err
	}
	for _, name := range []string{"opencode.json", "opencode.jsonc"} {
		for d := dir; ; d = filepath.Dir(d) {
			if _, err := os.Lstat(filepath.Join(d, name)); err == nil {
				hits = append(hits, filepath.Join(d, name))
			}
			if d == filepath.Dir(d) {
				break
			}
		}
	}
	loaded := loadableInstructionHits(hits, deny, dir)
	// In a checkout, Git's folders are shown read-only and the repository's own committed
	// instruction files are allowed (checkout_author.go). Project configuration stays off either
	// way (opencodeProcessEnv), and opencode.json is never allowed.
	var reads []string
	if ws.Checkout != nil {
		if reads, err = checkoutAuthorReadDirs("OpenCode", ws, deny); err != nil {
			return nil, err
		}
		if err := checkoutInstructionRefusal(context.Background(), "OpenCode", ws, dir, loaded); err != nil {
			return nil, err
		}
	} else if len(loaded) > 0 {
		return nil, refuse("OpenCode would load instructions or configuration from %s. Remove it to run OpenCode.", strings.Join(loaded, ", "))
	}
	var prefixes []string
	for _, tmp := range []string{"/var/tmp", os.TempDir()} {
		c, err := canonicalPath(tmp)
		if err != nil || !safePrefix.MatchString(c) {
			return nil, fmt.Errorf("the temporary folder %s cannot be fenced for OpenCode (%v)", tmp, err)
		}
		if !slices.Contains(prefixes, c+"/controlrod-") {
			prefixes = append(prefixes, c+"/controlrod-")
		}
	}
	tok := make([]byte, 24)
	if _, err := rand.Read(tok); err != nil {
		return nil, err
	}
	cfg := &opencodeBridgeConfig{DataDir: own[0], CacheDir: own[1], Model: model, Token: hex.EncodeToString(tok), Server: server}
	cfg.Workspace, cfg.Denied, cfg.DeniedPrefixes, cfg.Checker, cfg.Prompt = dir, deny, prefixes, ws.Checker, Prompt
	cfg.Hosts = opencodeHosts(provider)
	if server != nil {
		cfg.Hosts = []string{server.Addr}
	}
	ws.EgressHosts = cfg.Hosts
	cfg.ReadDirs = reads
	if ws.Checkout != nil {
		cfg.Prompt = checkoutPrompt(ws)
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
		cfg.Prompt = CheckerPrompt
	} else {
		cfg.WriteDirs = []string{dir}
	}
	runHome, err := makeGrokRunHome(dir)
	if err != nil {
		return nil, fmt.Errorf("prepare OpenCode's run home: %w", err)
	}
	ws.RunHome = runHome
	cfg.RunHome = runHome
	return cfg, nil
}

// opencodeHosts are the hosts OpenCode's proxy allows: the chosen provider's API and the model
// list OpenCode reads at start (models.opencode.ai, measured with 1.19.6; models.dev before it).
func opencodeHosts(provider string) []string {
	var hosts []string
	for _, h := range append(slices.Clone(opencodeProviders[provider]), "models.opencode.ai", "models.dev") {
		hosts = append(hosts, h+":443")
	}
	return hosts
}

func (opencodeAdapter) LaunchInfo(run Run, _ *Workspace, p *SandboxPolicy) Launch {
	l := baseLaunch(run)
	l.Sandbox = sandboxLabel(p)
	for _, t := range opencodeTools {
		l.AllowedTools = append(l.AllowedTools, opencodeMCPName+"_"+t)
	}
	return l
}

func (opencodeAdapter) TurnEnd(line string) (bool, bool) {
	l, ok := parseOpencode(line)
	if !ok || l.Bridge != "result" {
		return false, false
	}
	return true, l.OK == nil || !*l.OK
}

func (opencodeAdapter) Normalize(line string, now time.Time) []Event {
	l, ok := parseOpencode(line)
	if !ok {
		return nil
	}
	at := now.UTC().Format(time.RFC3339Nano)
	if l.Bridge == "result" {
		if l.OK == nil || !*l.OK {
			why := l.Reason
			if why == "" {
				why = "OpenCode stopped before finishing"
			}
			return []Event{{Kind: EvError, At: at, Text: clipText(why)}}
		}
		return nil
	}
	switch l.Type {
	case "tool_use":
		name := strings.TrimPrefix(l.Part.Tool, opencodeMCPName+"_")
		e := Event{Kind: EvToolEnd, At: at, Tool: token(name, 60), CallID: token(l.Part.CallID, 120), OK: yes(l.Part.State.Status == "completed")}
		if t := l.Part.State.Output; t != "" {
			e.Text = clipText(t)
		} else if t := l.Part.State.Error; t != "" {
			e.Text = clipText(t)
		}
		start := Event{Kind: EvToolStart, At: at, Tool: token(name, 60), Summary: toolLabel(name, l.Part.State.Input),
			InputDigest: digestOf(l.Part.State.Input), CallID: token(l.Part.CallID, 120)}
		return []Event{start, e}
	case "text":
		if t := strings.TrimSpace(l.Part.Text); t != "" {
			return []Event{{Kind: EvMessage, At: at, Text: clipText(t)}}
		}
	case "step_finish":
		if tk := l.Part.Tokens; tk != nil {
			return []Event{{Kind: EvUsage, At: at, InputTokens: wholeInput(tk.Input, tk.Cache.Read, tk.Cache.Write), OutputTokens: tk.Output, CachedTokens: tk.Cache.Read}}
		}
	case "error":
		return []Event{{Kind: EvError, At: at, Text: clipText(l.errorText())}}
	}
	return nil
}

func (opencodeAdapter) StreamLabel(line string) string {
	l, ok := parseOpencode(line)
	if !ok {
		return ""
	}
	if l.Bridge == "result" {
		return "Finishing"
	}
	if l.Type == "tool_use" {
		name := strings.TrimPrefix(l.Part.Tool, opencodeMCPName+"_")
		return toolLabel(name, l.Part.State.Input)
	}
	return ""
}

// StreamModel: OpenCode's JSON stream does not name the model, so the run's requested model is
// what the bridge was started with (its configuration pins it).
func (opencodeAdapter) StreamModel(string) string { return "" }
