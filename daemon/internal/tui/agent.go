package tui

import (
	"context"
	"net/http"
	"os/exec"
	"path/filepath"
	"strings"
)

// CodingAgent is an agent command line a person codes with in a terminal.
type CodingAgent struct {
	Ecosystem string // the board's name for it (workspace-projects.ts author.ecosystem)
	Bin       string
	Name      string
}

// CodingAgents in the order tried when nothing picks one.
var CodingAgents = []CodingAgent{
	{"claude", "claude", "Claude Code"},
	{"codex", "codex", "Codex"},
	{"opencode", "opencode", "OpenCode"},
	{"grok", "grok", "Grok"},
	{"agy", "agy", "Antigravity"},
	{"cursor", "cursor-agent", "Cursor"},
}

// PickAgent is the coding agent for the repository at dir: CONTROLROD_AGENT when set, else the
// author the board picks for the project with this repository, else the first one installed.
// ok is false when no agent command line is installed.
func PickAgent(ctx context.Context, baseURL, token, dir string, getenv func(string) string, lookPath func(string) (string, error)) (CodingAgent, bool) {
	installed := func(a CodingAgent) bool { _, err := lookPath(a.Bin); return err == nil }
	byName := func(n string) (CodingAgent, bool) {
		n = strings.ToLower(strings.TrimSpace(n))
		for _, a := range CodingAgents {
			if n == a.Ecosystem || n == a.Bin {
				return a, true
			}
		}
		return CodingAgent{}, false
	}
	if a, ok := byName(getenv("CONTROLROD_AGENT")); ok && installed(a) {
		return a, true
	}
	if baseURL != "" {
		var projects []struct {
			Repo   string `json:"repo"`
			Author struct {
				Ecosystem string `json:"ecosystem"`
			} `json:"author"`
		}
		top := repoName(dir)
		hc := &http.Client{Timeout: DefaultClientTimeout}
		if top != "" && top != "." && getJSON(ctx, hc, strings.TrimRight(baseURL, "/")+"/workspace/projects", token, &projects) == nil {
			for _, p := range projects {
				if p.Repo != "" && strings.EqualFold(filepath.Base(p.Repo), top) {
					if a, ok := byName(p.Author.Ecosystem); ok && installed(a) {
						return a, true
					}
				}
			}
		}
	}
	for _, a := range CodingAgents {
		if installed(a) {
			return a, true
		}
	}
	return CodingAgent{}, false
}

// repoName names the repository dir is in. For a linked worktree it is the
// main checkout's folder name, so a worktree still matches its project.
func repoName(dir string) string {
	c := exec.Command("git", "rev-parse", "--path-format=absolute", "--git-common-dir")
	c.Dir = dir
	if out, err := c.Output(); err == nil {
		common := strings.TrimSpace(string(out))
		if filepath.Base(common) == ".git" {
			return filepath.Base(filepath.Dir(common))
		}
	}
	return filepath.Base(gitTop(dir))
}

// gitTop is the top folder of the repository dir is in, else dir itself.
func gitTop(dir string) string {
	c := exec.Command("git", "rev-parse", "--show-toplevel")
	c.Dir = dir
	if out, err := c.Output(); err == nil {
		if t := strings.TrimSpace(string(out)); t != "" {
			return t
		}
	}
	return dir
}
