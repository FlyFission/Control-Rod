package runner

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
)

// The OpenCode Go Seatbelt bridge (change record opencode-go-seat). The daemon runs it as
// `controlrod opencode-bridge`; see opencodeAdapter for what it fences and why.
//
// Confinement layers:
//   - macOS Seatbelt profile: denies ~ and all policy-denied paths, denies Keychain/desktop
//     escalation programs and services, restricts writes strictly to RunHome + the role's allowed
//     targets (workspace for author/intake; verdict files + scratch/evidence for pre-check), and
//     denies all outbound network except localhost:<proxyPort>.
//   - Local EgressFilter (ADR 0021: zero TLS MITM, zero credential injection): allows CONNECT
//     tunnels only to the hosts registered for OpenCode Go (opencode.ai:443).
//   - Per-run OPENCODE_CONFIG (read-only inside Seatbelt): locks enabled_providers to
//     ["opencode-go"], pins the registered open-weight model, disables MCP/share/autoupdate, and
//     sets role-scoped tool permissions.

const (
	opencodeBridgeCommand    = "opencode-bridge"
	opencodeBridgeConfigFlag = "--bridge-config="
	opencodeConfigFile       = "opencode.json"
	opencodeDefaultModel     = "opencode-go/glm-5.3"
	opencodeTestedVersion    = "1.0.0"
	opencodeMaxLine          = 64 << 20
)

// opencodeAuthReadFiles are the credential store files OpenCode reads in its data dir
// (~/.local/share/opencode/). Control Rod never reads or copies these files (ADR 0021);
// Seatbelt reopens only these exact files read-only to the OpenCode process itself.
var opencodeAuthReadFiles = []string{
	"auth.json",
	"opencode.db",
	"opencode.db-wal",
	"opencode.db-shm",
}

// opencodeBridgeConfig is everything the bridge needs, computed by the daemon and passed inline,
// never as a writable file, so nothing an agent can write configures the run.
type opencodeBridgeConfig struct {
	Workspace      string   `json:"workspace"`
	RunHome        string   `json:"run_home"`
	AuthDir        string   `json:"auth_dir"`
	Denied         []string `json:"denied"`
	DeniedPrefixes []string `json:"denied_prefixes,omitempty"`
	WriteDirs      []string `json:"write_dirs"`
	WriteFiles     []string `json:"write_files,omitempty"`
	Hosts          []string `json:"hosts"`
	Model          string   `json:"model"`
	Checker        bool     `json:"checker,omitempty"`
}

func (c *opencodeBridgeConfig) configPath() string {
	return filepath.Join(c.RunHome, opencodeConfigFile)
}

// opencodeProcessProfile builds the macOS Seatbelt profile for the OpenCode process and its child
// commands. Seatbelt evaluates rules last-first, so allows after a deny reopen only the named paths.
func opencodeProcessProfile(c *opencodeBridgeConfig, exe string, proxyPort int) string {
	var b strings.Builder
	b.WriteString("(version 1)\n(allow default)\n")
	// Network strictly to Control Rod's local host-allowlist CONNECT proxy.
	b.WriteString("(deny network-outbound)\n")
	b.WriteString(fmt.Sprintf("(allow network-outbound\n    (remote ip \"localhost:%d\"))\n", proxyPort))
	// Deny Keychain and desktop escalation programs & mach services.
	sbplRule(&b, "deny", "process-exec", "literal", grokTermDeniedPrograms)
	sbplRule(&b, "deny", "mach-lookup", "global-name", grokTermDeniedServices)
	// Deny all writes and all policy-denied reads by default.
	b.WriteString("(deny file-write*)\n")
	sbplRule(&b, "deny", "file-read*", "subpath", c.Denied)
	sbplRule(&b, "deny", "file-read*", "regex", prefixRegexes(c.DeniedPrefixes))
	// Reopen metadata traversal for ancestors of Workspace, RunHome, AuthDir, and exe.
	var meta []string
	for _, p := range []string{c.Workspace, c.RunHome, c.AuthDir, exe} {
		meta = append(meta, ancestors(p)...)
	}
	meta = append(meta, c.AuthDir)
	slices.Sort(meta)
	sbplRule(&b, "allow", "file-read-metadata", "literal", slices.Compact(meta))
	// Reopen reads for workspace, RunHome, the verified binary, and OpenCode's auth files.
	sbplRule(&b, "allow", "file-read*", "subpath", []string{c.Workspace, c.RunHome})
	readLiterals := make([]string, 0, len(opencodeAuthReadFiles)+1)
	readLiterals = append(readLiterals, exe)
	for _, f := range opencodeAuthReadFiles {
		readLiterals = append(readLiterals, filepath.Join(c.AuthDir, f))
	}
	sbplRule(&b, "allow", "file-read*", "literal", readLiterals)
	// Reopen writes ONLY for RunHome, the role's WriteDirs, WriteFiles, and standard /dev targets.
	writeDirs := append([]string{c.RunHome}, c.WriteDirs...)
	sbplRule(&b, "allow", "file-write*", "subpath", writeDirs)
	writeLiterals := append(slices.Clone(c.WriteFiles), grokDevWrites...)
	sbplRule(&b, "allow", "file-write*", "literal", writeLiterals)
	// Lock Control Rod's generated OPENCODE_CONFIG read-only inside RunHome so the agent cannot edit it.
	sbplRule(&b, "deny", "file-write*", "literal", []string{c.configPath()})
	return b.String()
}

// opencodeConfigJSON builds the per-run OPENCODE_CONFIG JSON file that pins OpenCode to the
// opencode-go provider, disables MCP/sharing/autoupdate, and aligns tool permissions with the role.
func opencodeConfigJSON(c *opencodeBridgeConfig) ([]byte, error) {
	perm := map[string]any{
		"external_directory": "deny",
		"webfetch":           "deny",
		"websearch":          "deny",
		"doom_loop":          "deny",
		"read":               "allow",
		"bash":               "allow",
	}
	if c.Checker {
		perm["edit"] = map[string]string{
			"*":                              "deny",
			"scratch/verification.json":      "allow",
			"scratch/criterion-results.json": "allow",
			"scratch/evidence/*":             "allow",
		}
	} else {
		perm["edit"] = "allow"
	}
	doc := map[string]any{
		"$schema":           "https://opencode.ai/config.json",
		"model":             c.Model,
		"enabled_providers": []string{"opencode-go"},
		"autoupdate":        false,
		"share":             "disabled",
		"mcp":               map[string]any{},
		"permission":        perm,
	}
	return json.MarshalIndent(doc, "", "  ")
}

// opencodeBridgeEnv builds the isolated environment passed to the sandboxed opencode process.
func opencodeBridgeEnv(baseEnv []string, cfg *opencodeBridgeConfig, proxyAddr string) []string {
	env := ChildEnv(baseEnv)
	// Remove any inherited proxy or OpenCode config overrides before setting Control Rod's.
	drop := map[string]bool{
		"OPENCODE_CONFIG": true, "OPENCODE_CONFIG_DIR": true, "OPENCODE_CONFIG_CONTENT": true,
		"HTTP_PROXY": true, "HTTPS_PROXY": true, "ALL_PROXY": true, "NO_PROXY": true,
		"http_proxy": true, "https_proxy": true, "all_proxy": true, "no_proxy": true,
	}
	filtered := env[:0]
	for _, kv := range env {
		k, _, _ := strings.Cut(kv, "=")
		if drop[k] {
			continue
		}
		filtered = append(filtered, kv)
	}
	proxyURL := "http://" + proxyAddr
	return withEnv(filtered,
		"HOME="+cfg.RunHome,
		"XDG_CONFIG_HOME="+filepath.Join(cfg.RunHome, "config"),
		"XDG_CACHE_HOME="+filepath.Join(cfg.RunHome, "cache"),
		"XDG_STATE_HOME="+filepath.Join(cfg.RunHome, "state"),
		"XDG_DATA_HOME="+filepath.Dir(cfg.AuthDir),
		"TMPDIR="+filepath.Join(cfg.RunHome, "tmp"),
		"OPENCODE_CONFIG="+cfg.configPath(),
		"OPENCODE_DISABLE_AUTOUPDATE=true",
		"DO_NOT_TRACK=1",
		"HTTP_PROXY="+proxyURL,
		"HTTPS_PROXY="+proxyURL,
		"ALL_PROXY="+proxyURL,
		"http_proxy="+proxyURL,
		"https_proxy="+proxyURL,
		"all_proxy="+proxyURL,
		"NO_PROXY=",
		"no_proxy=",
	)
}
