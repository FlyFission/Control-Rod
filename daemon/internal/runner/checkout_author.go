package runner

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// Grok CLI and OpenCode author in a repository checkout (change records grok-seat and
// opencode-seat, issue #384). Their bridges fence every command and file operation to the
// workspace, so a checkout needs two things more than a plain workspace:
//
//   - Git's own folders for the checkout (its linked worktree folder and the repository's shared
//     folder) shown read-only, so git status and git diff work. Writes stay in the checkout, so
//     git's history, hooks and settings cannot be changed.
//   - The repository's own instruction files allowed: most repositories commit an AGENTS.md. Only
//     plain-text instruction files that the bound commit holds, unchanged and not links, count as
//     the repository's own. Folders that can hold hooks, plugins, skills or settings (.claude,
//     .agents, .grok, .opencode, opencode.json…) are still refused, as is anything untracked,
//     changed, or above the checkout. One exception, for OpenCode: a .agents folder that holds only
//     a committed plugin catalog (catalogOnlyAgentsFolder).

// declarativeInstructionNames are the instruction files that are text only: an agent reads them,
// nothing runs them. Everything else isReservedInstruction names can hold settings, hooks or
// plugins.
var declarativeInstructionNames = map[string]bool{
	"agents.md": true, "claude.md": true, "gemini.md": true,
	"agents.override.md": true, "claude.local.md": true,
}

// checkoutAuthorReadDirs checks a Grok or OpenCode author run in a checkout and returns Git's
// folders for it, canonical, to show read-only. agent is the display name; deny is the run's
// canonical denied list. It refuses a checker (checkers never get a checkout) and a Git folder
// that holds a denied path (showing it would show that path too), or that sits inside a denied
// folder the checkout itself is not in (a login folder, say).
func checkoutAuthorReadDirs(agent string, ws *Workspace, deny []string) ([]string, error) {
	if ws.Checker {
		return nil, refuse("%s checks work in its own folder, never in a repository checkout.", agent)
	}
	b := ws.Checkout
	if b.GitDir == "" || b.CommonDir == "" {
		return nil, errors.New("the checkout binding has no Git folders")
	}
	dir, err := canonicalPath(ws.Dir)
	if err != nil {
		return nil, fmt.Errorf("the checkout cannot be resolved (%v), so %s cannot be fenced", err, agent)
	}
	var reads []string
	for _, g := range []string{b.GitDir, b.CommonDir} {
		c, err := canonicalPath(g)
		if err != nil {
			return nil, fmt.Errorf("the checkout's Git folder %s cannot be resolved (%v), so %s cannot be fenced", g, err, agent)
		}
		for _, d := range deny {
			if within(d, c) {
				return nil, refuse("The checkout's Git folder %s holds %s, which is kept from every run, so %s cannot work in it.", c, d, agent)
			}
			if within(c, d) && !within(dir, d) {
				return nil, refuse("The checkout's Git folder %s is inside %s, which is kept from every run, so %s cannot work in it.", c, d, agent)
			}
		}
		if !slices.Contains(reads, c) {
			reads = append(reads, c)
		}
	}
	return reads, nil
}

// loadableInstructionHits are the hits the agent can read: those in the workspace, which the fences
// reopen even when a denied folder (the home folder, say) holds it, and those in no denied folder.
func loadableInstructionHits(hits, deny []string, dir string) []string {
	var out []string
	for _, h := range hits {
		if within(h, dir) || !slices.ContainsFunc(deny, func(d string) bool { return within(h, d) }) {
			out = append(out, h)
		}
	}
	return out
}

// catalogOnlyAgentsFolder reports whether h is the checkout's own .agents folder holding nothing but
// plugins/marketplace.json, and returns that file. It is a catalog another agent reads to offer
// plugins; OpenCode takes only skills from .agents. Anything else in the folder, a link, or an agent
// other than OpenCode keeps the refusal. The caller still requires the file to be as committed.
func catalogOnlyAgentsFolder(agent, h, dir string) (string, bool) {
	if agent != "OpenCode" || h != filepath.Join(dir, ".agents") {
		return "", false
	}
	holdsOnly := func(folder, name string) bool {
		fi, err := os.Lstat(folder)
		if err != nil || !fi.IsDir() {
			return false
		}
		entries, err := os.ReadDir(folder)
		return err == nil && len(entries) == 1 && entries[0].Name() == name
	}
	plugins := filepath.Join(h, "plugins")
	if !holdsOnly(h, "plugins") || !holdsOnly(plugins, "marketplace.json") {
		return "", false
	}
	return filepath.Join(plugins, "marketplace.json"), true
}

// checkoutInstructionRefusal refuses when an instruction file the agent would load (hits, from
// upwardInstructionHits and the agent's own names) is not the repository's own: outside the
// checkout, not plain text, a link, or not exactly as the bound commit holds it.
func checkoutInstructionRefusal(ctx context.Context, agent string, ws *Workspace, dir string, hits []string) error {
	if len(hits) == 0 {
		return nil
	}
	var own []string
	for _, h := range hits {
		if f, ok := catalogOnlyAgentsFolder(agent, h, dir); ok {
			h = f
		} else if !within(h, dir) || !declarativeInstructionNames[strings.ToLower(filepath.Base(h))] {
			return refuse("%s would load %s, which can hold settings, hooks or plugins that Control Rod cannot fence. Remove it to run %s, or pick Claude Code or Codex for this card.", agent, h, agent)
		}
		fi, err := os.Lstat(h)
		if err != nil {
			return fmt.Errorf("cannot read %s while checking %s's instructions: %w", h, agent, err)
		}
		if !fi.Mode().IsRegular() {
			return refuse("The checkout's %s is a link or not a plain file, so %s could load instructions from outside the repository. Remove it to run %s.", h, agent, agent)
		}
		own = append(own, h)
	}
	list := strings.Join(own, ", ")
	switch problem, err := pathsAsCommitted(ctx, dir, ws.Checkout.Head, own); {
	case err != nil:
		return refuse("Control Rod could not check %s against the repository (%v), so %s does not start.", list, err, agent)
	case problem != asCommitted:
		return refuse("%s is not as the card's starting commit holds it, and %s would load it as instructions. Commit it or undo the change to run %s.", list, agent, agent)
	}
	return nil
}
