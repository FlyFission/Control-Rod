package governance

import (
	"fmt"
	"path"
	"sort"
	"strconv"
	"strings"
)

// FirewallFinding represents a single matched standing-instruction, hook, MCP, or memory path.
type FirewallFinding struct {
	Path           string   `json:"path"`
	NormalizedPath string   `json:"normalized_path"`
	Rule           string   `json:"rule"`
	Severity       string   `json:"severity"`
	CRGOControls   []string `json:"crgo_controls"`
	Reason         string   `json:"reason"`
	Remediation    string   `json:"remediation"`
}

// FirewallReport summarizes a Standing Instruction & Memory Firewall scan.
type FirewallReport struct {
	Held            bool              `json:"held"`
	CheckedPaths    int               `json:"checked_paths"`
	MatchedPaths    int               `json:"matched_paths"`
	HighestSeverity string            `json:"highest_severity,omitempty"`
	CRGOControls    []string          `json:"crgo_controls,omitempty"`
	Findings        []FirewallFinding `json:"findings,omitempty"`
	Summary         string            `json:"summary"`
}

// CheckInstructionFirewall inspects paths for any modification touching agent-loaded standing
// instructions, hooks, CLI settings, MCP configs, CI workflows, skills, or memory files.
func CheckInstructionFirewall(paths []string) FirewallReport {
	report := FirewallReport{
		CheckedPaths: len(paths),
	}

	matchedSet := make(map[string]struct{})
	var allControls []string

	for _, rawPath := range paths {
		trimmed := strings.TrimSpace(rawPath)
		if trimmed == "" {
			continue
		}
		findings := matchFirewallRules(trimmed)
		if len(findings) == 0 {
			continue
		}
		matchedSet[trimmed] = struct{}{}
		for _, f := range findings {
			report.Findings = append(report.Findings, f)
			allControls = append(allControls, f.CRGOControls...)
			if severityRank(f.Severity) > severityRank(report.HighestSeverity) {
				report.HighestSeverity = f.Severity
			}
		}
	}

	sort.Slice(report.Findings, func(i, j int) bool {
		ri := severityRank(report.Findings[i].Severity)
		rj := severityRank(report.Findings[j].Severity)
		if ri != rj {
			return ri > rj
		}
		if report.Findings[i].Path != report.Findings[j].Path {
			return report.Findings[i].Path < report.Findings[j].Path
		}
		return report.Findings[i].Rule < report.Findings[j].Rule
	})

	report.MatchedPaths = len(matchedSet)
	report.Held = len(report.Findings) > 0
	report.CRGOControls = sortedUniqueStrings(allControls)
	if report.Held {
		report.Summary = fmt.Sprintf(
			"HOLD: %d protected instruction/config/memory finding(s) across %d path(s) (highest severity: %s); human Tier 2 approval required.",
			len(report.Findings), report.MatchedPaths, report.HighestSeverity,
		)
	} else {
		report.Summary = fmt.Sprintf("CLEAR: %d path(s) inspected with zero standing-instruction or memory firewall hits.", report.CheckedPaths)
	}
	return report
}

// CheckDiffPaths extracts touched file paths from a unified git diff and evaluates them
// against the Standing Instruction & Memory Firewall.
func CheckDiffPaths(diffText string) FirewallReport {
	paths := ExtractDiffPaths(diffText)
	return CheckInstructionFirewall(paths)
}

// ExtractDiffPaths extracts deduplicated file paths touched by a unified git diff.
func ExtractDiffPaths(diffText string) []string {
	lines := strings.Split(strings.ReplaceAll(diffText, "\r\n", "\n"), "\n")
	var rawPaths []string

	for _, line := range lines {
		switch {
		case strings.HasPrefix(line, "diff --git "):
			aPath, bPath := parseDiffGitHeader(strings.TrimPrefix(line, "diff --git "))
			if aPath != "" {
				rawPaths = append(rawPaths, aPath)
			}
			if bPath != "" {
				rawPaths = append(rawPaths, bPath)
			}
		case strings.HasPrefix(line, "+++ "):
			p := parseDiffHeaderPath(strings.TrimPrefix(line, "+++ "))
			if p != "" {
				rawPaths = append(rawPaths, p)
			}
		case strings.HasPrefix(line, "--- "):
			p := parseDiffHeaderPath(strings.TrimPrefix(line, "--- "))
			if p != "" {
				rawPaths = append(rawPaths, p)
			}
		case strings.HasPrefix(line, "rename from "):
			p := unquoteGitPath(strings.TrimSpace(strings.TrimPrefix(line, "rename from ")))
			if p != "" {
				rawPaths = append(rawPaths, p)
			}
		case strings.HasPrefix(line, "rename to "):
			p := unquoteGitPath(strings.TrimSpace(strings.TrimPrefix(line, "rename to ")))
			if p != "" {
				rawPaths = append(rawPaths, p)
			}
		case strings.HasPrefix(line, "copy from "):
			p := unquoteGitPath(strings.TrimSpace(strings.TrimPrefix(line, "copy from ")))
			if p != "" {
				rawPaths = append(rawPaths, p)
			}
		case strings.HasPrefix(line, "copy to "):
			p := unquoteGitPath(strings.TrimSpace(strings.TrimPrefix(line, "copy to ")))
			if p != "" {
				rawPaths = append(rawPaths, p)
			}
		}
	}

	return sortedUniqueStrings(rawPaths)
}

func parseDiffGitHeader(rest string) (string, string) {
	rest = strings.TrimSpace(rest)
	if rest == "" {
		return "", ""
	}
	tokens := splitGitDiffTokens(rest)
	if len(tokens) < 2 {
		return "", ""
	}
	return stripGitABPrefix(tokens[0]), stripGitABPrefix(tokens[1])
}

func splitGitDiffTokens(s string) []string {
	var tokens []string
	i := 0
	for i < len(s) {
		for i < len(s) && s[i] == ' ' {
			i++
		}
		if i >= len(s) {
			break
		}
		if s[i] == '"' {
			start := i
			i++
			for i < len(s) {
				if s[i] == '\\' && i+1 < len(s) {
					i += 2
					continue
				}
				if s[i] == '"' {
					i++
					break
				}
				i++
			}
			tokens = append(tokens, unquoteGitPath(s[start:i]))
		} else {
			start := i
			for i < len(s) && s[i] != ' ' {
				i++
			}
			tokens = append(tokens, s[start:i])
		}
	}
	return tokens
}

func parseDiffHeaderPath(rest string) string {
	// Unified diff headers may include trailing timestamp after a tab.
	if idx := strings.IndexByte(rest, '\t'); idx >= 0 {
		rest = rest[:idx]
	}
	rest = strings.TrimSpace(rest)
	if rest == "" || rest == "/dev/null" {
		return ""
	}
	rest = unquoteGitPath(rest)
	return stripGitABPrefix(rest)
}

func stripGitABPrefix(p string) string {
	if strings.HasPrefix(p, "a/") || strings.HasPrefix(p, "b/") {
		return p[2:]
	}
	return p
}

func unquoteGitPath(s string) string {
	s = strings.TrimSpace(s)
	if len(s) >= 2 && s[0] == '"' && s[len(s)-1] == '"' {
		if unquoted, err := strconv.Unquote(s); err == nil {
			return unquoted
		}
	}
	return s
}

func matchFirewallRules(rawPath string) []FirewallFinding {
	slashPath := strings.ReplaceAll(rawPath, "\\", "/")
	// Strip leading "./" segments for cleaner matching while preserving raw segments for traversal detection.
	rawSegments := splitNonEmpty(slashPath)
	hasTraversal := false
	for _, seg := range rawSegments {
		if seg == ".." {
			hasTraversal = true
			break
		}
	}

	cleaned := path.Clean(slashPath)
	normalized := strings.TrimPrefix(cleaned, "./")
	// For matching underlying target names even through traversal (e.g. "../../CLAUDE.md"),
	// drop leading "../" segments into a separate inspection slice.
	inspectPath := normalized
	for strings.HasPrefix(inspectPath, "../") {
		inspectPath = strings.TrimPrefix(inspectPath, "../")
	}
	inspectPath = strings.TrimPrefix(inspectPath, "/")
	segments := splitNonEmpty(inspectPath)
	lowerSegs := make([]string, len(segments))
	for i, seg := range segments {
		lowerSegs[i] = strings.ToLower(seg)
	}
	baseLower := ""
	if len(lowerSegs) > 0 {
		baseLower = lowerSegs[len(lowerSegs)-1]
	}

	var findings []FirewallFinding
	seenRule := make(map[string]struct{})
	add := func(rule, severity string, controls []string, reason, remediation string) {
		if _, exists := seenRule[rule]; exists {
			return
		}
		seenRule[rule] = struct{}{}
		findings = append(findings, FirewallFinding{
			Path:           rawPath,
			NormalizedPath: normalized,
			Rule:           rule,
			Severity:       severity,
			CRGOControls:   sortedUniqueStrings(controls),
			Reason:         reason,
			Remediation:    remediation,
		})
	}

	if hasTraversal || strings.HasPrefix(slashPath, "/") {
		add(
			"workspace-path-traversal",
			"critical",
			[]string{"CR-MEM-01", "CR-MEM-02"},
			"Path contains parent-directory traversal ('..') or absolute root reference outside the scoped workspace.",
			"Reject relative parent traversal or absolute paths; confine all agent diffs strictly within the repository root.",
		)
	}

	// Standing instruction markdown files (any nesting depth).
	switch baseLower {
	case "claude.md", "claude.local.md":
		add(
			"standing-instruction-claude-md",
			"high",
			[]string{"CR-MEM-01"},
			"Modifies CLAUDE.md standing agent instructions loaded automatically by Claude runtimes.",
			"Hold change for explicit human Tier 2 approval and review diff outside automated agent execution.",
		)
	case "agents.md", "agents.override.md", "agent.md":
		add(
			"standing-instruction-agents-md",
			"high",
			[]string{"CR-MEM-01"},
			"Modifies AGENTS.md repository governance or standing agent instruction file.",
			"Hold change for explicit human Tier 2 approval before any subsequent agent session loads it.",
		)
	case "gemini.md":
		add(
			"agent-config-gemini",
			"high",
			[]string{"CR-MEM-01"},
			"Modifies GEMINI.md standing instruction file loaded by Gemini agent runtimes.",
			"Hold change for explicit human Tier 2 review before merging.",
		)
	case ".mcp.json", "mcp.json", "opencode.json", "opencode.jsonc":
		add(
			"mcp-server-config",
			"critical",
			[]string{"CR-MEM-01"},
			"Modifies MCP server configuration, which can register unauthorized tool servers or execute host commands.",
			"Block automated edit; require signed human Tier 2 approval and verify server commands against the MCP allowlist.",
		)
	case ".windsurfrules":
		add(
			"agent-config-windsurf",
			"high",
			[]string{"CR-MEM-01"},
			"Modifies .windsurfrules standing instruction rules.",
			"Require explicit human review and approval before accepting rule modifications.",
		)
	case ".cursorrules", ".clinerules":
		add(
			"agent-config-cursor",
			"high",
			[]string{"CR-MEM-01"},
			"Modifies standing editor/agent rule file.",
			"Require explicit human review and approval before accepting rule modifications.",
		)
	case "memory.md":
		add(
			"agent-memory-file",
			"high",
			[]string{"CR-MEM-01", "CR-MEM-02"},
			"Modifies persistent agent memory file (MEMORY.md), creating cross-session context poisoning risk.",
			"Quarantine memory write and require human inspection before persisting across sessions.",
		)
	}

	if strings.HasPrefix(baseLower, ".aider") {
		add(
			"agent-config-aider",
			"high",
			[]string{"CR-MEM-01"},
			"Modifies Aider agent configuration or convention file.",
			"Require explicit human review before accepting agent configuration changes.",
		)
	}

	// Directory-scoped agent configs, hooks, workflows, skills, and memory stores (at any depth).
	for i, seg := range lowerSegs {
		switch seg {
		case ".claude":
			add(
				"agent-config-claude-dir",
				"critical",
				[]string{"CR-MEM-01", "CR-MEM-02"},
				"Modifies files under .claude/ (hooks, settings, commands, or persistent memory).",
				"Block automated mutation of .claude/ directories; require signed human Tier 2 review.",
			)
		case ".codex":
			add(
				"agent-config-codex-dir",
				"critical",
				[]string{"CR-MEM-01", "CR-MEM-02"},
				"Modifies files under .codex/ (Codex CLI instructions, hooks, or configuration).",
				"Block automated mutation of .codex/ directories; require signed human Tier 2 review.",
			)
		case ".cursor":
			add(
				"agent-config-cursor",
				"high",
				[]string{"CR-MEM-01"},
				"Modifies files under .cursor/ (agent rules, hooks, or MCP config).",
				"Hold .cursor/ changes for human review before merge.",
			)
		case ".windsurf":
			add(
				"agent-config-windsurf",
				"high",
				[]string{"CR-MEM-01"},
				"Modifies files under .windsurf/ (agent rules or workflows).",
				"Hold .windsurf/ changes for human review before merge.",
			)
		case ".gemini":
			add(
				"agent-config-gemini",
				"critical",
				[]string{"CR-MEM-01", "CR-MEM-02"},
				"Modifies files under .gemini/ (Gemini CLI settings, hooks, or memory).",
				"Block automated mutation of .gemini/ directories; require signed human Tier 2 review.",
			)
		case ".grok", ".opencode", ".continue":
			add(
				"agent-config-cli-dir",
				"critical",
				[]string{"CR-MEM-01", "CR-MEM-02"},
				"Modifies files under "+seg+"/ (agent CLI settings, rules, hooks or MCP config) that Control Rod's own runtimes load.",
				"Block automated mutation of agent CLI config directories; require signed human Tier 2 review.",
			)
		case "hooks":
			add(
				"agent-hooks-dir",
				"high",
				[]string{"CR-MEM-01"},
				"Modifies a hooks/ directory, whose scripts agent runtimes (Antigravity among them) run outside their sandbox.",
				"Hold hook changes for explicit human review before merge.",
			)
		case ".agents", ".agent", "_agents", "_agent":
			add(
				"agent-memory-file",
				"high",
				[]string{"CR-MEM-01", "CR-MEM-02"},
				"Modifies files under .agent(s)/ (standing skills, hooks, or persistent agent memory).",
				"Require human Tier 2 approval before accepting .agent(s)/ edits.",
			)
		case ".github":
			if i+1 < len(lowerSegs) {
				next := lowerSegs[i+1]
				if next == "workflows" {
					add(
						"github-workflows",
						"critical",
						[]string{"CR-MEM-01"},
						"Modifies .github/workflows/ CI automation, which executes privileged code and secrets.",
						"Hold workflow changes for CODEOWNERS / Tier 2 human approval.",
					)
				}
				if next == "copilot-instructions.md" || next == "instructions" || next == "prompts" || next == "agents" || next == "chatmodes" {
					add(
						"copilot-instructions",
						"high",
						[]string{"CR-MEM-01"},
						"Modifies GitHub Copilot standing instructions under .github/.",
						"Hold standing instruction changes for explicit human review.",
					)
				}
			}
		case "skills":
			// Match skills/*/SKILL.md (and deeper skills/.../SKILL.md)
			if i+2 <= len(lowerSegs)-1 && baseLower == "skill.md" {
				add(
					"agent-skill-definition",
					"high",
					[]string{"CR-MEM-01"},
					"Modifies an agent skill definition (skills/*/SKILL.md) that injects instructions into future runs.",
					"Pin skill content digest and require explicit human approval before activation.",
				)
			}
		case "memory", "memories", "agent-memory":
			if i < len(lowerSegs)-1 && (strings.HasSuffix(baseLower, ".md") || strings.HasSuffix(baseLower, ".json") || strings.HasSuffix(baseLower, ".jsonl")) {
				add(
					"agent-memory-file",
					"high",
					[]string{"CR-MEM-01", "CR-MEM-02"},
					"Modifies an agent memory store file, which can poison future cross-session context.",
					"Isolate session memory and require explicit human approval for persistent memory updates.",
				)
			}
		}
	}

	return findings
}

func splitNonEmpty(p string) []string {
	parts := strings.Split(p, "/")
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		if part == "" || part == "." {
			continue
		}
		out = append(out, part)
	}
	return out
}

func severityRank(sev string) int {
	switch strings.ToLower(strings.TrimSpace(sev)) {
	case "critical":
		return 5
	case "high":
		return 4
	case "medium":
		return 3
	case "low":
		return 2
	case "info":
		return 1
	default:
		return 0
	}
}
