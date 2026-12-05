// What the card terminal's status bar shows, the same whichever agent the card uses: the folder's
// branch and changes, the card's agent and model and how its run stands, and the one-press actions
// that fit this folder (the repository's own check commands, and reopening an agent's last session).
import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import type { Db } from "./db/index.js";
import { type AgentSession, liveAgentSession } from "./agent-sessions.js";
import { type RepoCommand, detectRepoCommands } from "./repo-commands.js";

const run = promisify(execFile);

export interface GitStatus {
  branch: string | null;
  /** Files changed, staged or not, including untracked ones. */
  changed: number;
  ahead: number;
  behind: number;
  upstream: string | null;
}

export interface CardAgent {
  /** claude, codex, agy, grok, opencode, or another runtime's name. */
  runtime: string;
  model: string | null;
  role: string;
  status: string;
}

export interface TerminalAction {
  id: string;
  label: string;
  /** Typed into the shell, as if the person typed it, and run with Enter. */
  command: string;
}

export interface TerminalStatus {
  git: GitStatus | null;
  agent: CardAgent | null;
  /** The agent running in this folder now, from its own session record (model, context, limits). */
  live: AgentSession | null;
  run: TerminalAction[];
  resume: TerminalAction[];
}

/** Parses `git status --porcelain=v2 --branch`. */
export function parseGitStatus(out: string): GitStatus {
  const s: GitStatus = { branch: null, changed: 0, ahead: 0, behind: 0, upstream: null };
  for (const line of out.split("\n")) {
    if (line.startsWith("# branch.head ")) {
      const b = line.slice("# branch.head ".length).trim();
      s.branch = b === "(detached)" ? null : b;
    } else if (line.startsWith("# branch.upstream ")) {
      s.upstream = line.slice("# branch.upstream ".length).trim();
    } else if (line.startsWith("# branch.ab ")) {
      const m = /\+(\d+) -(\d+)/.exec(line);
      if (m) {
        s.ahead = Number(m[1]);
        s.behind = Number(m[2]);
      }
    } else if (/^[12u?] /.test(line)) {
      s.changed++;
    }
  }
  return s;
}

export async function gitStatus(folder: string, env: NodeJS.ProcessEnv = process.env): Promise<GitStatus | null> {
  try {
    // The person's environment without Control Rod's own settings; no fsmonitor, no system config,
    // no index lock taken.
    const { stdout } = await run("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"], {
      cwd: folder,
      timeout: 5000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...env, GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
    });
    return parseGitStatus(stdout);
  } catch {
    return null;
  }
}

/** Runtime names as the status bar shows them. */
function runtimeName(provider: unknown): string {
  const p = String(provider ?? "").toLowerCase();
  if (p === "anthropic" || p === "claude" || p === "claude-code") return "claude";
  if (p === "openai" || p === "codex") return "codex";
  if (p === "agy" || p === "antigravity" || p === "gemini-cli") return "agy";
  if (p === "grok" || p === "xai" || p === "grok-cli") return "grok";
  return p;
}

/** The card's newest run that an agent was seated for: who, which model, and how it stands. */
export async function cardAgent(db: Db, packageId: string): Promise<CardAgent | null> {
  const r = await db.query<{ role: string; status: string; body: { runtime?: { provider?: string; model?: string } } }>(
    `select role, status, body from runs
      where package_id = $1 and coalesce(body->'runtime'->>'provider', 'any') <> 'any'
      order by created_at desc, id desc limit 1`,
    [packageId],
  );
  const row = r.rows[0];
  if (!row) return null;
  const model = row.body.runtime?.model;
  return { runtime: runtimeName(row.body.runtime?.provider), model: model && model !== "any" ? model : null, role: row.role, status: row.status };
}

const pathCache = new Map<string, { at: number; found: boolean }>();

/** Whether a program is on PATH, remembered for a minute (the status bar asks every few seconds). */
function onPath(name: string, env: NodeJS.ProcessEnv): boolean {
  const key = `${name}\0${env.PATH ?? ""}`;
  const hit = pathCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.found;
  const found = lookPath(name, env);
  pathCache.set(key, { at: Date.now(), found });
  return found;
}

function lookPath(name: string, env: NodeJS.ProcessEnv): boolean {
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;
    try {
      if (statSync(join(dir, name)).isFile()) return true;
    } catch {
      // not here
    }
  }
  return false;
}

/**
 * Reopening an agent's own last session in this folder, for each agent CLI installed. These are the
 * person's interactive sessions (Control Rod's own runs are headless and keep none).
 */
export const RESUME: readonly { runtime: string; bin: string; label: string; command: string }[] = [
  { runtime: "claude", bin: "claude", label: "Claude Code: continue the last session here", command: "claude --continue" },
  { runtime: "codex", bin: "codex", label: "Codex: resume the last session", command: "codex resume --last" },
  { runtime: "opencode", bin: "opencode", label: "opencode: continue the last session here", command: "opencode --continue" },
];

export function resumeActions(agent: CardAgent | null, env: NodeJS.ProcessEnv): TerminalAction[] {
  const installed = RESUME.filter((r) => onPath(r.bin, env));
  // The card's own agent first.
  installed.sort((a, b) => Number(b.runtime === agent?.runtime) - Number(a.runtime === agent?.runtime));
  return installed.map((r) => ({ id: `resume-${r.runtime}`, label: r.label, command: r.command }));
}

const RUN_LABEL: Record<RepoCommand["kind"], string> = { test: "Run tests", lint: "Lint", typecheck: "Type check", build: "Build" };

export function runActions(folder: string): TerminalAction[] {
  if (!existsSync(folder)) return [];
  return detectRepoCommands(folder).map((c) => ({ id: `run-${c.kind}`, label: `${RUN_LABEL[c.kind]} (${c.command})`, command: c.command }));
}

export async function terminalStatus(db: Db, packageId: string, folder: string, env: NodeJS.ProcessEnv): Promise<TerminalStatus> {
  const [git, agent] = await Promise.all([gitStatus(folder, env), cardAgent(db, packageId)]);
  return { git, agent, live: liveAgentSession(folder, env), run: runActions(folder), resume: resumeActions(agent, env) };
}
