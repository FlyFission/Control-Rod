/**
 * The standing instruction and memory firewall (CR-MEM-01): which repository paths agents treat as
 * instructions. Pure and import-free, so work.ts and the card terminal share it without a cycle.
 */

/* ---- Standing Instruction & Memory Firewall (CR-MEM-01) ---- */

/**
 * Exact basenames (case-insensitive) treated as standing agent instructions or
 * MCP definitions, maintaining parity with `daemon/internal/runner/checker.go`.
 */
const STANDING_INSTRUCTION_FILES: ReadonlySet<string> = new Set([
  "claude.md",
  "claude.local.md",
  "agents.md",
  "agents.override.md",
  "agent.md",
  "gemini.md",
  ".cursorrules",
  ".windsurfrules",
  ".clinerules",
  "copilot-instructions.md",
]);

const MCP_CONFIG_FILES: ReadonlySet<string> = new Set([
  ".mcp.json",
  "mcp.json",
  "opencode.json",
  "opencode.jsonc",
]);

/**
 * Exact directory segments (case-insensitive) loaded by agent runtimes as
 * standing rules, skills, settings, or hooks (parity with `checker.go`).
 */
const AGENT_CONFIG_DIRS: ReadonlySet<string> = new Set([
  ".claude",
  ".codex",
  ".agents",
  ".agent",
  "_agents",
  "_agent",
  ".grok",
  ".opencode",
  ".cursor",
  ".windsurf",
  ".clinerules",
  ".gemini",
  ".continue",
]);

export type InstructionFindingCategory =
  | "standing-instruction"
  | "agent-config-dir"
  | "mcp-config"
  | "hooks"
  | "ci-workflow";

export interface InstructionFirewallFinding {
  controlId: "CR-MEM-01";
  path: string;
  normalizedPath: string;
  matchedRule: string;
  category: InstructionFindingCategory;
  action: "hold";
  reason: string;
}

export interface InstructionFirewallReport {
  controlId: "CR-MEM-01";
  checkedCount: number;
  held: boolean;
  holdings: InstructionFirewallFinding[];
  allowedPaths: string[];
}

function normalizeFirewallPath(raw: string): string {
  const slash = raw.trim().replaceAll("\\", "/").replace(/\/+/g, "/");
  return slash.replace(/^(?:\.\/|\/)+/, "").replace(/\/+$/, "");
}

function matchInstructionPath(rawPath: string): InstructionFirewallFinding | null {
  const normalizedPath = normalizeFirewallPath(rawPath);
  if (!normalizedPath) return null;

  const segments = normalizedPath.split("/").filter(Boolean);
  const lowerSegments = segments.map((s) => s.toLowerCase());
  const basename = lowerSegments[lowerSegments.length - 1] ?? "";

  // 1. GitHub Actions workflows & GitHub Copilot instruction directories
  if (lowerSegments.length >= 2 && lowerSegments[0] === ".github" && lowerSegments[1] === "workflows") {
    return {
      controlId: "CR-MEM-01",
      path: rawPath,
      normalizedPath,
      matchedRule: ".github/workflows/",
      category: "ci-workflow",
      action: "hold",
      reason: "Modifies CI workflow automation under .github/workflows/, requiring explicit human review (CR-MEM-01).",
    };
  }
  if (lowerSegments.length >= 2 && lowerSegments[0] === ".github" && ["instructions", "prompts", "agents", "chatmodes"].includes(lowerSegments[1]!)) {
    return {
      controlId: "CR-MEM-01",
      path: rawPath,
      normalizedPath,
      matchedRule: `.github/${lowerSegments[1]}/`,
      category: "standing-instruction",
      action: "hold",
      reason: `Modifies standing repository agent instructions under .github/${lowerSegments[1]}/ (CR-MEM-01).`,
    };
  }

  // 2. MCP configuration files
  if (MCP_CONFIG_FILES.has(basename)) {
    return {
      controlId: "CR-MEM-01",
      path: rawPath,
      normalizedPath,
      matchedRule: basename,
      category: "mcp-config",
      action: "hold",
      reason: `Modifies MCP server configuration file (${basename}), requiring explicit human approval (CR-MEM-01).`,
    };
  }

  // 3. Standing instruction files (CLAUDE.md, AGENTS.md, GEMINI.md, etc.)
  if (STANDING_INSTRUCTION_FILES.has(basename)) {
    return {
      controlId: "CR-MEM-01",
      path: rawPath,
      normalizedPath,
      matchedRule: basename,
      category: "standing-instruction",
      action: "hold",
      reason: `Modifies standing agent instruction file (${basename}), requiring explicit human approval (CR-MEM-01).`,
    };
  }

  // 4. Agent config/skill/rule directories (.claude/, .codex/, .agents/, .agent/, etc.)
  for (const seg of lowerSegments) {
    if (AGENT_CONFIG_DIRS.has(seg)) {
      return {
        controlId: "CR-MEM-01",
        path: rawPath,
        normalizedPath,
        matchedRule: `${seg}/`,
        category: "agent-config-dir",
        action: "hold",
        reason: `Touches reserved agent configuration or skill directory (${seg}/), requiring explicit human approval (CR-MEM-01).`,
      };
    }
  }

  // 5. Hook directories (parity with checker.go reservedInstructionNames["hooks"])
  for (const seg of lowerSegments) {
    if (seg === "hooks") {
      return {
        controlId: "CR-MEM-01",
        path: rawPath,
        normalizedPath,
        matchedRule: "hooks/",
        category: "hooks",
        action: "hold",
        reason: "Touches executable hooks directory (hooks/), requiring explicit human approval (CR-MEM-01).",
      };
    }
  }

  return null;
}

/**
 * TypeScript parity helper for the Standing Instruction & Memory Firewall (CR-MEM-01).
 * Evaluates candidate file paths and returns CR-MEM-01 holdings for any path that alters
 * standing agent instructions, agent config directories, MCP server configs, hooks, or
 * CI workflow definitions.
 */
export function checkInstructionPaths(paths: readonly string[]): InstructionFirewallReport {
  const holdings: InstructionFirewallFinding[] = [];
  const allowedPaths: string[] = [];

  for (const p of paths) {
    const finding = matchInstructionPath(p);
    if (finding) {
      holdings.push(finding);
    } else {
      allowedPaths.push(p);
    }
  }

  return {
    controlId: "CR-MEM-01",
    checkedCount: paths.length,
    held: holdings.length > 0,
    holdings,
    allowedPaths,
  };
}
