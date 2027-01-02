package runner

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
)

// The OpenCode bridge (change record opencode-seat). The daemon runs it as `controlrod
// opencode-bridge`. OpenCode runs its tools inside its own process and has no sandbox Control Rod
// can configure, so the bridge takes every tool away from it and offers its own instead:
//
//   - OpenCode runs under the same process fence as Grok (Seatbelt on macOS, bubblewrap on Linux):
//     it reads its program, its own data and cache folders (its login is there), the workspace and
//     a per-run home; it writes only its data, cache and run home, never the workspace; its network
//     goes only to the bridge's proxy, which allows the chosen provider's hosts, and to the bridge's
//     tool server.
//   - Its configuration is Control Rod's alone (OPENCODE_CONFIG_CONTENT, with project config, user
//     config, plugins, skills and Claude Code files off): every built-in tool is denied, and the
//     only tools are the bridge's MCP server's (bash, read, write, edit), allowed by name.
//   - The bridge runs each of those tools under the command fence: no network, no home folder,
//     login or run home, and writes only where the role may write.
//   - The bridge reads OpenCode's JSON stream: a tool that is not the bridge's ends the run.
//   - A local model ("local/NAME") is reached through the bridge too: see opencode_local.go.

const (
	opencodeBridgeCommand = "opencode-bridge"
	opencodeMCPName       = "controlrod"
	opencodeMCPPort       = 3129
	opencodeStderrLog     = "opencode-stderr.log"
	opencodeConfigDir     = "config"
	opencodeStateDir      = "state"
)

// opencodeTools are the bridge's tools, as OpenCode names them (server name, "_", tool name).
var opencodeTools = []string{"bash", "read", "write", "edit"}

// opencodeToolMissed reports a call to a tool that does not exist: OpenCode ran nothing and told the
// model which tools it has, in these words (measured: 1.19.6, then 2.7.0). Smaller models make this
// mistake and recover, so it does not end the run. Any other answer from a foreign tool does.
func opencodeToolMissed(l opencodeLine) bool {
	s := l.Part.State
	return s.Status == "error" && s.Output == "" &&
		(strings.HasPrefix(s.Error, "Model tried to call unavailable tool ") ||
			strings.HasPrefix(s.Error, "No tool named ") && strings.Contains(s.Error, " is currently available."))
}

func opencodeToolAllowed(name string) bool {
	rest, ok := strings.CutPrefix(name, opencodeMCPName+"_")
	return ok && slices.Contains(opencodeTools, rest)
}

// opencodeProviders are the OpenCode providers a seat may use, with the hosts each one's API is
// on. The large vendors (Anthropic, OpenAI, Google, xAI and the clouds that resell them) are not
// here: each has its own seat, and a run on their models through OpenCode would be counted as the
// wrong vendor. An OpenCode seat is the council's open-model seat.
var opencodeProviders = map[string][]string{
	"opencode":        {"opencode.ai"},
	"zai":             {"api.z.ai"},
	"zai-coding-plan": {"api.z.ai"},
	"zhipuai":         {"open.bigmodel.cn"},
	"moonshotai":      {"api.moonshot.ai"},
	"moonshotai-cn":   {"api.moonshot.cn"},
	"deepseek":        {"api.deepseek.com"},
	"openrouter":      {"openrouter.ai"},
	"mistral":         {"api.mistral.ai"},
	"groq":            {"api.groq.com"},
	"alibaba":         {"dashscope-intl.aliyuncs.com"},
	"cerebras":        {"api.cerebras.ai"},
	"fireworks-ai":    {"api.fireworks.ai"},
	"togetherai":      {"api.together.xyz"},
	"minimax":         {"api.minimax.io"},
}

// opencodeVendorModel matches model names of the vendors that have their own seats, which a router
// (OpenRouter, OpenCode Zen) can also serve.
func opencodeVendorModel(name string) bool {
	n := strings.ToLower(name)
	if i := strings.LastIndex(n, "/"); i >= 0 {
		n = n[i+1:]
	}
	for _, p := range []string{"claude", "gpt-", "gpt5", "o1", "o3", "o4", "codex", "gemini", "gemma", "grok", "chatgpt"} {
		if strings.HasPrefix(n, p) {
			return true
		}
	}
	return false
}

// opencodeModel splits "provider/model" and reports whether a seat may run it.
func opencodeModel(m string) (provider string, ok bool) {
	provider, model, found := strings.Cut(m, "/")
	if !found || provider == "" || model == "" || strings.ContainsAny(m, " \t\r\n\x00") || strings.HasPrefix(m, "-") {
		return "", false
	}
	if provider == opencodeLocalProvider {
		return provider, localModelIDRE.MatchString(model) && !localVendorModel(model)
	}
	if _, known := opencodeProviders[provider]; !known || opencodeVendorModel(model) {
		return provider, false
	}
	return provider, true
}

// opencodeBridgeConfig is everything the bridge needs, computed by the daemon and passed inline.
// The fence fields are the Grok bridge's (GrokHome unused).
type opencodeBridgeConfig struct {
	grokBridgeConfig
	// DataDir is OpenCode's data folder ($XDG_DATA_HOME/opencode): its login, database and logs.
	DataDir string `json:"data_dir"`
	// CacheDir is OpenCode's cache folder ($XDG_CACHE_HOME/opencode).
	CacheDir string `json:"cache_dir"`
	Model    string `json:"model"`
	// Token is the bearer the bridge's tool server requires, so no other local program can call it.
	Token string `json:"token"`
	// Server is the model server of a local seat, and nil for every other.
	Server *modelServer `json:"server,omitempty"`

	// window is the local model's context window in tokens, when its server states one (0 when not).
	window int
	// serverPort is the one loopback port OpenCode's own server listens on, set by the bridge where the
	// fence does not give OpenCode a loopback of its own (macOS). 0 where it does.
	serverPort int
}

func (c *opencodeBridgeConfig) fence() *grokBridgeConfig { return &c.grokBridgeConfig }

// opencodeRunArgs are OpenCode's arguments after its program.
var opencodeRunArgs = []string{"run", "--format", "json"}

// opencodeConfigContent is the whole OpenCode configuration a seat runs with.
func opencodeConfigContent(c *opencodeBridgeConfig, mcpURL string) string {
	provider, _ := opencodeModel(c.Model)
	cfg := map[string]any{
		"$schema":           "https://opencode.ai/config.json",
		"autoupdate":        false,
		"share":             "disabled",
		"snapshot":          false,
		"lsp":               false,
		"formatter":         false,
		"instructions":      []string{},
		"plugin":            []string{},
		"enabled_providers": []string{provider},
		"model":             c.Model,
		// Rules are matched last first: everything is denied, then the bridge's tools allowed.
		"permission": map[string]any{"*": "deny", opencodeMCPName + "_*": "allow"},
		"mcp": map[string]any{opencodeMCPName: map[string]any{
			"type": "remote", "url": mcpURL, "enabled": true, "oauth": false,
			"headers": map[string]string{"Authorization": "Bearer " + c.Token},
		}},
	}
	if c.Server != nil {
		name := strings.TrimPrefix(c.Model, opencodeLocalProvider+"/")
		m := map[string]any{"name": name}
		if c.window > 0 {
			m["limit"] = map[string]int{"context": c.window, "output": min(c.window/4, 32000)}
		}
		cfg["provider"] = map[string]any{provider: map[string]any{
			"npm": "@ai-sdk/openai-compatible", "name": "Local model",
			"options": map[string]string{"baseURL": strings.TrimSuffix(mcpURL, "/mcp") + "/model/v1", "apiKey": c.Token},
			"models":  map[string]any{name: m},
		}}
		cfg["small_model"] = c.Model
	}
	raw, _ := json.Marshal(cfg)
	return string(raw)
}

// opencodeProcessEnv is OpenCode's environment: the run home as HOME, its config and state in the
// run home, its real data and cache folders, everything that loads user or project content off,
// and the bridge's proxy.
func opencodeProcessEnv(base []string, c *opencodeBridgeConfig, proxy, mcpURL string) []string {
	env := cleanEnv(base)
	env = slices.DeleteFunc(env, func(kv string) bool {
		k, _, _ := strings.Cut(kv, "=")
		k = strings.ToUpper(k)
		return strings.HasPrefix(k, "OPENCODE_") || strings.HasPrefix(k, "XDG_")
	})
	env = append(env,
		"HOME="+c.RunHome,
		"TMPDIR="+filepath.Join(c.RunHome, grokTmpDir)+"/",
		"XDG_DATA_HOME="+filepath.Dir(c.DataDir),
		"XDG_CACHE_HOME="+filepath.Dir(c.CacheDir),
		"XDG_CONFIG_HOME="+filepath.Join(c.RunHome, opencodeConfigDir),
		"XDG_STATE_HOME="+filepath.Join(c.RunHome, opencodeStateDir),
		"OPENCODE_CONFIG_CONTENT="+opencodeConfigContent(c, mcpURL),
		"OPENCODE_DISABLE_PROJECT_CONFIG=1", "OPENCODE_PURE=1", "OPENCODE_DISABLE_CLAUDE_CODE=1",
		"OPENCODE_DISABLE_EXTERNAL_SKILLS=1", "OPENCODE_DISABLE_AUTOUPDATE=1", "OPENCODE_DISABLE_LSP_DOWNLOAD=1",
		"OPENCODE_DISABLE_TERMINAL_TITLE=1",
	)
	if c.Server != nil {
		// A local run asks no model list on the internet; its filter would refuse it.
		env = append(env, "OPENCODE_DISABLE_MODELS_FETCH=1")
	}
	if c.serverPort != 0 {
		// Other programs on this computer can reach that port, so OpenCode's server asks for the token.
		env = append(env, "OPENCODE_PASSWORD="+c.Token, "OPENCODE_SERVER_PASSWORD="+c.Token)
	}
	// The tool server is on loopback, which the proxy (rightly) refuses: OpenCode reaches it
	// directly, and loopback holds nothing else it may reach (the relay's ports on Linux, the two
	// ports the profile allows on macOS).
	return append(setProxyEnv(env, proxy), "NO_PROXY=127.0.0.1,localhost", "no_proxy=127.0.0.1,localhost")
}

// opencodeProcessProfile is the Seatbelt profile OpenCode runs under on macOS: grokProcessProfile's
// shape, with OpenCode's data and cache folders in place of Grok's named login files, and its
// network to the proxy, the bridge's tool server and its own server's one port only. Never
// "localhost:*": that would reach every other program's server on this computer, OpenCode's desktop
// service among them (issue #505).
func opencodeProcessProfile(c *opencodeBridgeConfig, exe string, proxyPort, mcpPort int) string {
	var b strings.Builder
	b.WriteString("(version 1)\n(allow default)\n")
	b.WriteString("(deny network-outbound)\n")
	b.WriteString("(allow network-outbound")
	for _, port := range []int{proxyPort, mcpPort, c.serverPort} {
		if port != 0 {
			fmt.Fprintf(&b, "\n    (remote ip \"localhost:%d\")", port)
		}
	}
	b.WriteString(")\n")
	b.WriteString("(deny file-write*)\n")
	sbplRule(&b, "deny", "file-read*", "subpath", c.Denied)
	sbplRule(&b, "deny", "file-read*", "regex", prefixRegexes(c.DeniedPrefixes))
	var meta []string
	for _, p := range append([]string{c.Workspace, c.RunHome, c.DataDir, c.CacheDir, exe}, c.ReadDirs...) {
		meta = append(meta, ancestors(p)...)
	}
	slices.Sort(meta)
	sbplRule(&b, "allow", "file-read-metadata", "literal", slices.Compact(meta))
	// A checkout's Git folders (ReadDirs) read-only, as for its commands.
	sbplRule(&b, "allow", "file-read*", "subpath", append([]string{c.Workspace, c.RunHome, c.DataDir, c.CacheDir}, c.ReadDirs...))
	sbplRule(&b, "allow", "file-read*", "literal", []string{exe})
	sbplRule(&b, "allow", "file-write*", "subpath", []string{c.RunHome, c.DataDir, c.CacheDir})
	sbplRule(&b, "allow", "file-write*", "literal", grokDevWrites)
	sbplRule(&b, "deny", "file-write*", "subpath", []string{c.termHome()})
	return b.String()
}

// ---- OpenCode's JSON stream ----

type opencodeLine struct {
	Type string `json:"type"`
	Part struct {
		Type   string `json:"type"`
		Tool   string `json:"tool"`
		CallID string `json:"callID"`
		Text   string `json:"text"`
		State  struct {
			Status string         `json:"status"`
			Input  map[string]any `json:"input"`
			Output string         `json:"output"`
			Error  string         `json:"error"`
		} `json:"state"`
		Tokens *struct {
			Input  *int `json:"input"`
			Output *int `json:"output"`
			Cache  struct {
				Read  *int `json:"read"`
				Write *int `json:"write"`
			} `json:"cache"`
		} `json:"tokens"`
	} `json:"part"`
	Error json.RawMessage `json:"error"`
	// The bridge's own result line.
	Bridge string `json:"opencode_bridge"`
	OK     *bool  `json:"ok"`
	Reason string `json:"reason"`
}

func (l opencodeLine) errorText() string {
	var e struct {
		Name string `json:"name"`
		Data struct {
			Message string `json:"message"`
		} `json:"data"`
	}
	if json.Unmarshal(l.Error, &e) != nil {
		return "an error"
	}
	if e.Data.Message != "" {
		return e.Data.Message
	}
	if e.Name != "" {
		return e.Name
	}
	return "an error"
}

func parseOpencode(line string) (opencodeLine, bool) {
	var l opencodeLine
	t := strings.TrimSpace(line)
	if !strings.HasPrefix(t, "{") || json.Unmarshal([]byte(t), &l) != nil || (l.Type == "" && l.Bridge == "") {
		return opencodeLine{}, false
	}
	return l, true
}
