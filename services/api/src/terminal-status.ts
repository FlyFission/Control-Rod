// What the card terminal's status bar shows, the same whichever agent the card uses: the folder's
// branch and changes, the card's agent and model and how its run stands, and the one-press actions
// that fit this folder (the repository's own check commands, and reopening an agent's last session).
import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import type { Db } from "./db/index.js";
import { type AgentSession, liveAgentSession } from "./agent-sessions.js";
import { type RepoCommand, commandInputs, detectRepoCommands } from "./repo-commands.js";
import { MAX_RUN_EVENTS } from "./run-limits.js";
import { boundGitDir, cardGitEnv, gitLinkIntact } from "./card-terminals.js";

const run = promisify(execFile);

export interface GitStatus {
  branch: string | null;
  /** Files changed, staged or not, including untracked ones. */
  changed: number;
  ahead: number;
  behind: number;
  upstream: string | null;
}

/** Tokens the card's newest run reported, as its agent counted them (never an estimate). */
export interface RunTokens {
  input: number | null;
  output: number | null;
  /** Input served from the agent's cache, where it reports that. */
  cached: number | null;
  /** True when the agent reported the whole run's counts in one figure; false when these add up its steps. */
  cumulative: boolean;
}

export interface CardAgent {
  /** claude, codex, agy, grok, opencode, or another runtime's name. */
  runtime: string;
  /** The model the agent reported using, else the one asked for; null when neither is known (never "default"). */
  model: string | null;
  /** Where the model came from: "reported" (the agent's own report, kept when the run finished), "log" (named in the first lines of a live run's stored log) or "configured" (what was asked for). */
  model_source: "reported" | "log" | "configured" | null;
  role: string;
  status: string;
  /** Tokens used by the run so far, or null when it reported none (or events were lost, so a total would be wrong). */
  tokens: RunTokens | null;
}

export interface TerminalAction {
  id: string;
  label: string;
  /** Typed into the shell, as if the person typed it, and run with Enter. */
  command: string;
  /**
   * Set when the card changed a file that decides what the command runs: the command is then typed
   * but not run, so the person reads it first. `runs` is the script's text, when it has one.
   */
  changed?: { files: string[]; runs?: string };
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

/**
 * The card folder's Git status, read through the Git folder bound at capture (`gitDir`), never through
 * whatever the folder's `.git` entry names now: the agent can write its folder, and a `.git` it points at a
 * Git folder of its own would have git run that folder's commands (a clean filter) as the person. Null
 * when the capture names no Git folder or the folder's `.git` no longer leads to it.
 */
export async function gitStatus(folder: string, gitDir: string | null, env: NodeJS.ProcessEnv = process.env): Promise<GitStatus | null> {
  if (!gitDir || !gitLinkIntact(folder, gitDir)) return null;
  try {
    // The person's environment without Control Rod's own settings; no fsmonitor, no system config,
    // no index lock taken. Git's own GIT_DIR-style settings from the environment are dropped too.
    const { stdout } = await run(
      "git",
      ["--git-dir", gitDir, "--work-tree", folder, "--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch", "--ignore-submodules=dirty"],
      {
        cwd: folder,
        timeout: 5000,
        maxBuffer: 4 * 1024 * 1024,
        env: cardGitEnv(env),
      },
    );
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

/** A model name worth showing: not the placeholders a run carries when no model was named. */
function realModel(m: unknown): string | null {
  if (typeof m !== "string") return null;
  const t = m.trim();
  return t && !/^(any|default)$/i.test(t) ? t : null;
}

/**
 * Runtimes whose usage events are one count per step, so adding them up is the run's total (Codex reports
 * one turn.completed per turn). Claude Code writes the same message's usage again for each of its content
 * blocks, so its steps cannot be added; its total is its own closing report. The Run view applies the same
 * rule (apps/web/src/components/run-usage.ts). A runtime not named here gets a total only from its own
 * cumulative report.
 */
const STEPS_ADD_UP = new Set(["codex"]);

/**
 * The tokens a run has reported so far, or null when its events cannot give a trustworthy total: the last
 * cumulative report where the agent made one (nothing added to it); else, for a runtime whose steps add
 * up, the steps' sum. A field is given only when every counted event carried it, and nothing when events
 * were lost (the same events budgets.ts settles).
 */
export async function runTokens(db: Db, runId: string, runtime: string): Promise<RunTokens | null> {
  const lost = await db.query("select 1 from run_events where run_id = $1 and (body->>'kind' = 'dropped' or seq > $2) limit 1", [runId, MAX_RUN_EVENTS]);
  if (lost.rowCount) return null;
  const r = await db.query<{ n: number; cum: boolean; ni: number; no: number; nk: number; i: string | null; o: string | null; k: string | null }>(
    `with usage as (select seq, body from run_events where run_id = $1 and body->>'kind' = 'usage'),
          counted as (
            select body, true as cum from usage where (body->>'cumulative')::boolean is true and seq = (select max(seq) from usage where (body->>'cumulative')::boolean is true)
            union all
            select body, false as cum from usage where not exists (select 1 from usage where (body->>'cumulative')::boolean is true))
     select count(*)::int as n, coalesce(bool_or(cum), false) as cum,
            count(body->'input_tokens')::int as ni, count(body->'output_tokens')::int as no, count(body->'cached_tokens')::int as nk,
            sum((body->>'input_tokens')::numeric)::text as i, sum((body->>'output_tokens')::numeric)::text as o, sum((body->>'cached_tokens')::numeric)::text as k
       from counted`, [runId]);
  const t = r.rows[0];
  if (!t || !t.n) return null;
  if (!t.cum && !STEPS_ADD_UP.has(runtime)) return null;
  const field = (count: number, sum: string | null) => (count === t.n && sum !== null ? Number(sum) : null);
  const out = { input: field(t.ni, t.i), output: field(t.no, t.o), cached: field(t.nk, t.k), cumulative: t.cum };
  return out.input === null && out.output === null ? null : out;
}

/** How many stored log lines are read to find a live run's model (never the whole log). */
const LOG_HEAD_LINES = 60;
/** A log line longer than this is skipped without parsing. */
const LOG_LINE_MAX = 64 * 1024;
const logModels = new Map<string, string>();
const LOG_MODELS_MAX = 200;

/**
 * The model a live run's agent has named, from the first lines of its stored log: the first line that is a
 * JSON object with a non-empty string `model` at the top level or at `message.model`. The rule names no
 * agent: a stream that never names its model, or whose first lines were trimmed away, gives null. Found
 * answers are kept per run for the life of the process (a small bounded map).
 */
export async function liveRunModel(db: Db, runId: string): Promise<string | null> {
  const hit = logModels.get(runId);
  if (hit) return hit;
  // The first retained position can be negative on a converted legacy log.
  // Bound chunk lookup before expanding lines, even for thousands of tiny batches.
  // A UTF-16 code unit takes at most three UTF-8 bytes. Keep a placeholder for
  // lines too long to parse so they still count toward the head limit.
  const r = await db.query<{ head: string[] | null }>(`
    select case when r.log_state is null then r.log[1:${LOG_HEAD_LINES}]
      else (r.log[2:] || array(
        select case when octet_length(l.line) > ${3 * LOG_LINE_MAX} then '' else l.line end
        from run_log_chunks c
        cross join lateral unnest(c.lines) with ordinality as l(line, ord)
        where c.run_id = r.id
          and c.first_line < r.log_total - (r.log_state->>'count')::int + ${LOG_HEAD_LINES}
        order by c.first_line, l.ord
        limit ${LOG_HEAD_LINES}
      ))[1:${LOG_HEAD_LINES}] end as head
    from runs r where r.id = $1`, [runId]);
  const found = modelFromLines(r.rows[0]?.head ?? []);
  if (found) {
    if (logModels.size >= LOG_MODELS_MAX) logModels.delete(logModels.keys().next().value!);
    logModels.set(runId, found);
  }
  return found;
}

export function modelFromLines(lines: readonly string[]): string | null {
  for (const line of lines) {
    if (line.length > LOG_LINE_MAX || !line.startsWith("{")) continue;
    let v: unknown;
    try {
      v = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof v !== "object" || v === null || Array.isArray(v)) continue;
    const top = (v as { model?: unknown }).model;
    const nested = ((v as { message?: unknown }).message as { model?: unknown } | null | undefined)?.model;
    const m = [top, nested].find((x): x is string => typeof x === "string" && x.trim() !== "");
    // Kept to a short run of plain characters, as the daemon keeps a reported model.
    const clean = m?.replace(/[^A-Za-z0-9._:/@-]/g, "").slice(0, 200);
    if (clean) return clean;
  }
  return null;
}

/** The card's newest run that an agent was seated for: who, which model, how it stands, and what it has used. */
export async function cardAgent(db: Db, packageId: string): Promise<CardAgent | null> {
  const r = await db.query<{ id: string; role: string; status: string; body: { runtime?: { provider?: string; model?: string }; trace?: { reported_model?: unknown } } }>(
    `select id, role, status, body from runs
      where package_id = $1 and coalesce(body->'runtime'->>'provider', 'any') <> 'any'
      order by created_at desc, id desc limit 1`,
    [packageId],
  );
  const row = r.rows[0];
  if (!row) return null;
  // The daemon reads the real model from the agent's own stream and reports it in the run's trace when the
  // run finishes (daemon/internal/runner types.go ReportedModel; work.ts keeps it as trace.reported_model).
  // Until then only the model asked for is on the run, and "default" there means none was named.
  const reported = realModel(row.body.trace?.reported_model);
  const configured = realModel(row.body.runtime?.model);
  // A live run has no trace yet, but its agent has usually named its model in the first lines it wrote.
  const fromLog = !reported && row.status === "running" ? realModel(await liveRunModel(db, row.id)) : null;
  const model = reported ?? fromLog ?? configured;
  const runtime = runtimeName(row.body.runtime?.provider);
  return {
    runtime,
    model,
    model_source: reported ? "reported" : fromLog ? "log" : configured ? "configured" : null,
    role: row.role,
    status: row.status,
    tokens: await runTokens(db, row.id, runtime),
  };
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
  { runtime: "agy", bin: "agy", label: "Antigravity: continue the last conversation here", command: "agy --continue" },
  { runtime: "grok", bin: "grok", label: "Grok Build: continue the last session here", command: "grok --continue" },
  { runtime: "cursor", bin: "cursor-agent", label: "Cursor: resume the last chat", command: "cursor-agent resume" },
];

export function resumeActions(agent: CardAgent | null, env: NodeJS.ProcessEnv): TerminalAction[] {
  const installed = RESUME.filter((r) => onPath(r.bin, env));
  // The card's own agent first.
  installed.sort((a, b) => Number(b.runtime === agent?.runtime) - Number(a.runtime === agent?.runtime));
  return installed.map((r) => ({ id: `resume-${r.runtime}`, label: r.label, command: r.command }));
}

const RUN_LABEL: Record<RepoCommand["kind"], string> = { test: "Run tests", lint: "Lint", typecheck: "Type check", build: "Build" };

/**
 * Which of `names` (files or folders at the top of the card folder) differ from the card's commit:
 * changed, added, deleted, or new and ignored. Read through the bound Git folder, as `gitStatus` is.
 * Null when that cannot be told, which callers treat as all changed.
 */
export async function changedSince(folder: string, gitDir: string | null, names: readonly string[], env: NodeJS.ProcessEnv = process.env): Promise<Set<string> | null> {
  if (!gitDir || !gitLinkIntact(folder, gitDir)) return null;
  try {
    const { stdout } = await run(
      "git",
      ["--git-dir", gitDir, "--work-tree", folder, "--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=matching", "--no-renames", "--ignore-submodules=dirty", "--", ...names.map((n) => `:(literal)${n}`)],
      { cwd: folder, timeout: 5000, maxBuffer: 4 * 1024 * 1024, env: cardGitEnv(env) },
    );
    const changed = new Set<string>();
    for (const entry of stdout.split("\0")) {
      const path = entry.slice(3);
      if (!path) continue;
      const top = path.split("/")[0]!;
      if (names.includes(top)) changed.add(top);
    }
    return changed;
  } catch {
    return null;
  }
}

export function runActions(folder: string): TerminalAction[] {
  return runCommands(folder).map(({ action }) => action);
}

function runCommands(folder: string): { command: RepoCommand; action: TerminalAction }[] {
  if (!existsSync(folder)) return [];
  return detectRepoCommands(folder).map((c) => ({ command: c, action: { id: `run-${c.kind}`, label: `${RUN_LABEL[c.kind]} (${c.command})`, command: c.command } }));
}

/** The run actions, each marked when the card changed a file that decides what it runs. */
export async function checkedRunActions(folder: string, gitDir: string | null, env: NodeJS.ProcessEnv = process.env): Promise<TerminalAction[]> {
  const commands = runCommands(folder);
  if (!commands.length) return [];
  const names = [...new Set(commands.flatMap(({ command }) => commandInputs(command)))];
  const changed = await changedSince(folder, gitDir, names, env);
  return commands.map(({ command, action }) => {
    const files = commandInputs(command).filter((n) => changed === null || changed.has(n));
    if (!files.length) return action;
    return { ...action, changed: { files: changed === null ? [command.source] : files, ...(command.script ? { runs: command.script } : {}) } };
  });
}

/**
 * Whether a program of this agent runs below `pid` (the terminal's pty helper) now. Its session record
 * stays fresh for a while after it quits, so the record alone kept naming an agent that had exited.
 * A process is the agent's when its program, or the script a runtime such as node runs, is named
 * after the agent (`claude`, `codex-aarch64-apple-darwin`, `node …/bin/codex.js`). Unknown (the
 * listing failed) reads as running: the bar only ever loses a name it cannot confirm is gone.
 */
export async function agentRunsUnder(pid: number, runtime: string): Promise<boolean> {
  let listing: string | null;
  try {
    listing = (await run("ps", ["-A", "-o", "pid=,ppid=,args="], { timeout: 2000, maxBuffer: 8 * 1024 * 1024 })).stdout;
  } catch (e) {
    // macOS ships ps setuid, and a sandbox refuses to start it. pgrep is not setuid: walk down
    // from the helper with it instead. Any other failure stays unknown.
    listing = (e as NodeJS.ErrnoException).code === "EPERM" ? await pgrepListing(pid) : null;
  }
  return listing === null ? true : agentInListing(listing, pid, runtime);
}

/** The processes below `root` as `pid ppid args` lines, read with pgrep, or null when unknown. */
export async function pgrepListing(root: number, limit = 512): Promise<string | null> {
  const lines: string[] = [];
  const queue = [root];
  const seen = new Set(queue);
  while (queue.length && lines.length < limit) {
    const parent = queue.shift()!;
    let out: string;
    try {
      // Each pgrep prints whole command lines with its own flag: -lf on macOS, -a on Linux.
      const whole = process.platform === "darwin" ? ["-lf"] : ["-a"];
      out = (await run("pgrep", [...whole, "-P", String(parent)], { timeout: 2000 })).stdout;
    } catch (e) {
      // pgrep exits 1 when nothing matches.
      if ((e as { code?: unknown }).code === 1) continue;
      return null;
    }
    for (const line of out.split("\n")) {
      const m = /^(\d+)\s+(.*)$/.exec(line);
      if (!m) continue;
      const child = Number(m[1]);
      if (seen.has(child)) continue;
      seen.add(child);
      queue.push(child);
      lines.push(`${child} ${parent} ${m[2]}`);
    }
  }
  // Stopped at the limit with parents left unread: the listing is not whole, so it is unknown.
  return queue.length ? null : lines.join("\n");
}

export function agentInListing(listing: string, pid: number, runtime: string): boolean {
  const children = new Map<number, number[]>();
  const args = new Map<number, string>();
  for (const line of listing.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (!m) continue;
    const [p, pp] = [Number(m[1]), Number(m[2])];
    args.set(p, m[3]!);
    children.set(pp, [...(children.get(pp) ?? []), p]);
  }
  const named = (a: string) =>
    a
      .split(/\s+/)
      .slice(0, 2)
      .some((t) => (t.split("/").pop() ?? "").startsWith(runtime));
  const seen = new Set<number>();
  const stack = [...(children.get(pid) ?? [])];
  while (stack.length) {
    const p = stack.pop()!;
    if (seen.has(p)) continue;
    seen.add(p);
    if (named(args.get(p) ?? "")) return true;
    stack.push(...(children.get(p) ?? []));
  }
  return false;
}

/** `repo` is a repository shell's own Git folder; a card's comes from its binding, and it has the card's agent. */
export async function terminalStatus(db: Db, packageId: string, folder: string, env: NodeJS.ProcessEnv, repo?: { gitDir: string | null }, helperPid?: number | null): Promise<TerminalStatus> {
  const gitDir = repo ? repo.gitDir : await boundGitDir(db, packageId);
  const [git, agent, runs] = await Promise.all([
    gitStatus(folder, gitDir, env),
    repo ? Promise.resolve(null) : cardAgent(db, packageId),
    checkedRunActions(folder, gitDir, env),
  ]);
  let live = liveAgentSession(folder, env);
  // Named only while that agent still runs in this terminal; a session record written moments ago
  // by an agent that has quit, or by one in another window, is not this terminal's.
  if (live && helperPid && !(await agentRunsUnder(helperPid, live.runtime))) live = null;
  return { git, agent, live, run: runs, resume: resumeActions(agent, env) };
}
