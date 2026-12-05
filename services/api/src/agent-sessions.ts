// The agent the person is running in a card terminal, read from the agent's own session record:
// which model, how full its context window is, and (Codex) its usage windows. Nothing is added to
// the agent's settings; each CLI already writes these files as it works, so the status bar looks the
// same whichever agent runs and whatever the person has set up for it.
//
// - Claude Code writes a transcript per session under ~/.claude/projects/<folder with every
//   non-alphanumeric character as "-">/<session>.jsonl; each assistant line carries the model and
//   the turn's token usage (input plus cache reads and writes is what the context holds).
// - Codex writes ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl: session_meta and turn_context name the
//   folder and model, and token_count events give the last turn's usage, the model's context window
//   and the subscription's rate-limit windows.
// - opencode keeps its sessions in a SQLite database (~/.local/share/opencode/opencode.db): the
//   session row names the folder and model, and the last assistant message carries its tokens.
//   Read-only, with node:sqlite; both the current (session_v2) and the older (session) tables.
// - Grok Build writes ~/.grok/sessions/<url-encoded folder>/<session>/ with summary.json
//   (current_model_id) and signals.json (contextTokensUsed).
// - Antigravity keeps its sessions as protobuf inside SQLite with no published layout, so it is not
//   read; the bar still shows the card's agent and its usage from the fuel gauge.
// Only sessions written to in the last LIVE_MS count, and only the tail of each file is read.
import { closeSync, fstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

/** A session counts as the one on screen while it was written to this recently. */
export const LIVE_MS = 30 * 60 * 1000;
/** Bytes read from the end of a session file. */
const TAIL = 512 * 1024;

export interface AgentSession {
  runtime: "claude" | "codex" | "opencode" | "grok";
  model: string | null;
  /** Tokens the context window holds after the last turn. */
  context_used: number | null;
  /** The model's context window, when the agent reports it. */
  context_limit: number | null;
  /** The agent's own usage windows, when it reports them (Codex). */
  limits: { name: string; used_percent: number; resets_at: string | null }[];
  updated_at: string;
}

function tail(path: string): string[] {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - TAIL);
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString("utf8").split("\n");
    if (start > 0) lines.shift(); // cut mid-line
    return lines.filter(Boolean);
  } finally {
    closeSync(fd);
  }
}

function parse(line: string): Record<string, any> | null {
  try {
    const v = JSON.parse(line);
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

function newest(dir: string, filter: (name: string) => boolean): { path: string; mtime: number } | null {
  let best: { path: string; mtime: number } | null = null;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return null;
  }
  for (const n of names) {
    if (!filter(n)) continue;
    try {
      const st = statSync(join(dir, n));
      if (st.isFile() && (!best || st.mtimeMs > best.mtime)) best = { path: join(dir, n), mtime: st.mtimeMs };
    } catch {
      // gone
    }
  }
  return best;
}

/** Claude Code's folder name for a working directory. */
export function claudeProjectName(folder: string): string {
  return folder.replace(/[^A-Za-z0-9]/g, "-");
}

export function claudeSession(folder: string, env: NodeJS.ProcessEnv, now = Date.now()): AgentSession | null {
  const home = env.CLAUDE_CONFIG_DIR || (env.HOME ? join(env.HOME, ".claude") : null);
  if (!home) return null;
  const file = newest(join(home, "projects", claudeProjectName(folder)), (n) => n.endsWith(".jsonl"));
  if (!file || now - file.mtime > LIVE_MS) return null;
  const lines = tail(file.path);
  for (let i = lines.length - 1; i >= 0; i--) {
    const v = parse(lines[i]!);
    const msg = v?.type === "assistant" ? v.message : null;
    const u = msg?.usage;
    // A subagent's turn (sidechain) is not the session's own model or context.
    if (!u || v!.isSidechain === true || typeof msg.model !== "string" || msg.model === "<synthetic>") continue;
    if (typeof v!.cwd === "string" && v!.cwd !== folder) return null;
    const used = num(u.input_tokens) + num(u.cache_read_input_tokens) + num(u.cache_creation_input_tokens);
    return { runtime: "claude", model: msg.model, context_used: used || null, context_limit: null, limits: [], updated_at: new Date(file.mtime).toISOString() };
  }
  return null;
}

const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);

export function codexSession(folder: string, env: NodeJS.ProcessEnv, now = Date.now()): AgentSession | null {
  const home = env.CODEX_HOME || (env.HOME ? join(env.HOME, ".codex") : null);
  if (!home) return null;
  // Today's and yesterday's folders hold any session written to in the last LIVE_MS.
  const files: { path: string; mtime: number }[] = [];
  for (const d of [new Date(now), new Date(now - 24 * 3600 * 1000)]) {
    const dir = join(home, "sessions", String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0"));
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const n of names) {
      if (!n.startsWith("rollout-") || !n.endsWith(".jsonl")) continue;
      try {
        const st = statSync(join(dir, n));
        if (now - st.mtimeMs <= LIVE_MS) files.push({ path: join(dir, n), mtime: st.mtimeMs });
      } catch {
        // gone
      }
    }
  }
  files.sort((a, b) => b.mtime - a.mtime);
  for (const f of files.slice(0, 20)) {
    // The folder is named at the start of the file: skip other folders' sessions before reading more.
    const first = firstCwd(f.path);
    if (first !== null && first !== folder) continue;
    const lines = tail(f.path);
    let cwd: string | null = null;
    let model: string | null = null;
    let usage: Record<string, any> | null = null;
    let limits: AgentSession["limits"] = [];
    for (const line of lines) {
      const v = parse(line);
      const p = v?.payload;
      if (!p) continue;
      if ((v!.type === "session_meta" || v!.type === "turn_context") && typeof p.cwd === "string") cwd = p.cwd;
      if (v!.type === "turn_context" && typeof p.model === "string") model = p.model;
      if (v!.type === "event_msg" && p.type === "token_count") {
        if (p.info) usage = p.info;
        if (p.rate_limits) limits = codexLimits(p.rate_limits, Date.parse(v!.timestamp ?? "") || f.mtime);
      }
    }
    // session_meta sits at the start of the file, which a long session's tail no longer holds.
    if (cwd === null) cwd = firstCwd(f.path);
    if (cwd !== folder) continue;
    const last = usage?.last_token_usage;
    return {
      runtime: "codex",
      model,
      context_used: last ? num(last.input_tokens) || null : null,
      context_limit: num(usage?.model_context_window) || null,
      limits,
      updated_at: new Date(f.mtime).toISOString(),
    };
  }
  return null;
}

function firstCwd(path: string): string | null {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(64 * 1024);
    const n = readSync(fd, buf, 0, buf.length, 0);
    for (const line of buf.subarray(0, n).toString("utf8").split("\n").slice(0, 20)) {
      const v = parse(line);
      if (typeof v?.payload?.cwd === "string") return v.payload.cwd;
    }
    return null;
  } finally {
    closeSync(fd);
  }
}

function codexLimits(rl: Record<string, any>, at: number): AgentSession["limits"] {
  const out: AgentSession["limits"] = [];
  for (const key of ["primary", "secondary"]) {
    const w = rl[key];
    if (!w || typeof w.used_percent !== "number") continue;
    const mins = num(w.window_minutes);
    const resetsIn = num(w.resets_in_seconds);
    const resetsAt = typeof w.resets_at === "number" ? new Date(w.resets_at * 1000).toISOString() : resetsIn ? new Date(at + resetsIn * 1000).toISOString() : null;
    out.push({ name: mins ? windowName(mins) : key, used_percent: w.used_percent, resets_at: resetsAt });
  }
  return out;
}

function windowName(minutes: number): string {
  if (minutes % 10080 === 0) return `${minutes / 10080}w`;
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

const cache = new Map<string, { at: number; value: AgentSession | null }>();
/** How long one look at the session files is reused (the status bar asks every few seconds). */
const CACHE_MS = 4000;

/** The agent session most recently written to in this folder, of any agent this can read. */
export function liveAgentSession(folder: string, env: NodeJS.ProcessEnv, now = Date.now()): AgentSession | null {
  const key = [folder, ...HOME_VARS.map((k) => env[k] ?? "")].join("\0");
  const hit = cache.get(key);
  if (hit && now - hit.at >= 0 && now - hit.at < CACHE_MS) return hit.value;
  const value = findLiveAgentSession(folder, env, now);
  cache.set(key, { at: now, value });
  if (cache.size > 100) cache.delete(cache.keys().next().value!);
  return value;
}

function findLiveAgentSession(folder: string, env: NodeJS.ProcessEnv, now: number): AgentSession | null {
  const found = [
    claudeSession(folder, env, now),
    codexSession(folder, env, now),
    opencodeSession(folder, env, now),
    grokSession(folder, env, now),
  ].filter((s): s is AgentSession => s !== null);
  found.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return found[0] ?? null;
}

/** The variables that move an agent's files; the cache is keyed by them. */
const HOME_VARS = ["HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "OPENCODE_DB", "GROK_HOME"] as const;

/** Whatever an agent reader cannot make sense of (a newer layout, a locked file) reads as no session. */
function quietly<T>(f: () => T | null): T | null {
  try {
    return f();
  } catch {
    return null;
  }
}

type Sqlite = { prepare(sql: string): { get(...a: unknown[]): any; all(...a: unknown[]): any[] }; close(): void };
let openSqlite: ((path: string) => Sqlite) | null | undefined;

/** node:sqlite, read-only, or null where this Node has none. */
function sqlite(path: string): Sqlite | null {
  if (openSqlite === undefined) {
    openSqlite = null;
    try {
      const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
      openSqlite = (p) => new DatabaseSync(p, { readOnly: true, timeout: 200 });
    } catch {
      // no node:sqlite
    }
  }
  return openSqlite ? openSqlite(path) : null;
}

function jsonOf(x: unknown): Record<string, any> | null {
  if (typeof x !== "string") return null;
  return parse(x);
}

export function opencodeSession(folder: string, env: NodeJS.ProcessEnv, now = Date.now()): AgentSession | null {
  const data = env.XDG_DATA_HOME || (env.HOME ? join(env.HOME, ".local", "share") : null);
  const path = env.OPENCODE_DB || (data ? join(data, "opencode", "opencode.db") : null);
  if (!path) return null;
  try {
    // The database is written to on every turn: an old one has no live session to read.
    const mtime = Math.max(statSync(path).mtimeMs, quietly(() => statSync(`${path}-wal`).mtimeMs) ?? 0);
    if (now - mtime > LIVE_MS) return null;
  } catch {
    return null;
  }
  return quietly(() => {
    const db = sqlite(path);
    if (!db) return null;
    try {
      const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name as string));
      if (tables.has("session_v2") && tables.has("session_message")) {
        const row = db
          .prepare(
            `SELECT s.model AS model, s.time_updated AS updated,
               (SELECT m.data FROM session_message m WHERE m.session_id = s.id AND m.type = 'assistant' ORDER BY m.seq DESC LIMIT 1) AS last
             FROM session_v2 s WHERE s.directory = ? AND s.parent_id IS NULL ORDER BY s.time_updated DESC LIMIT 1`,
          )
          .get(folder);
        if (row) {
          const last = jsonOf(row.last);
          const model = jsonOf(row.model)?.id ?? last?.model?.id ?? null;
          return opencodeResult(model, last?.tokens, num(row.updated), now);
        }
      }
      if (tables.has("session") && tables.has("message")) {
        const row = db
          .prepare(
            `SELECT s.time_updated AS updated,
               (SELECT m.data FROM message m WHERE m.session_id = s.id AND json_extract(m.data, '$.role') = 'assistant'
                ORDER BY m.time_created DESC LIMIT 1) AS last
             FROM session s WHERE s.directory = ? AND s.parent_id IS NULL ORDER BY s.time_updated DESC LIMIT 1`,
          )
          .get(folder);
        if (row) {
          const last = jsonOf(row.last);
          return opencodeResult(typeof last?.modelID === "string" ? last.modelID : null, last?.tokens, num(row.updated), now);
        }
      }
      return null;
    } finally {
      db.close();
    }
  });
}

function opencodeResult(model: unknown, tokens: Record<string, any> | undefined, updated: number, now: number): AgentSession | null {
  if (!updated || now - updated > LIVE_MS) return null;
  const used = tokens ? num(tokens.input) + num(tokens.cache?.read) + num(tokens.cache?.write) : 0;
  if (typeof model !== "string" && !used) return null;
  return {
    runtime: "opencode",
    model: typeof model === "string" ? model : null,
    context_used: used || null,
    context_limit: null,
    limits: [],
    updated_at: new Date(updated).toISOString(),
  };
}

export function grokSession(folder: string, env: NodeJS.ProcessEnv, now = Date.now()): AgentSession | null {
  const home = env.GROK_HOME || (env.HOME ? join(env.HOME, ".grok") : null);
  if (!home) return null;
  const root = join(home, "sessions");
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return null;
  }
  // The folder's directory name is the folder URL-encoded; decode rather than guess the encoder.
  const dir = names.find((n) => quietly(() => decodeURIComponent(n)) === folder);
  if (!dir) return null;
  let best: { path: string; mtime: number } | null = null;
  for (const id of quietly(() => readdirSync(join(root, dir))) ?? []) {
    for (const f of ["updates.jsonl", "signals.json", "summary.json"]) {
      const m = quietly(() => statSync(join(root, dir, id, f)).mtimeMs);
      if (m !== null && (!best || m > best.mtime)) best = { path: join(root, dir, id), mtime: m };
    }
  }
  if (!best || now - best.mtime > LIVE_MS) return null;
  const at = best.path;
  const summary = quietly(() => parse(readFileSync(join(at, "summary.json"), "utf8")));
  const signals = quietly(() => parse(readFileSync(join(at, "signals.json"), "utf8")));
  let used = num(signals?.contextTokensUsed);
  if (!used) {
    // Fall back to the last finished turn's input in the updates log.
    const lines = quietly(() => tail(join(at, "updates.jsonl"))) ?? [];
    for (let i = lines.length - 1; i >= 0 && !used; i--) {
      const v = parse(lines[i]!);
      const u = v?.usage ?? v?.params?.usage ?? v?.params?.update?.usage;
      if (u) used = num(u.inputTokens);
    }
  }
  const found = summary?.current_model_id ?? (Array.isArray(signals?.modelsUsed) ? signals!.modelsUsed.at(-1) : null);
  const model = typeof found === "string" ? found : null;
  // A session whose files this cannot read is no session: it must not hide a readable one.
  if (model === null && !used) return null;
  return {
    runtime: "grok",
    model,
    context_used: used || null,
    context_limit: null,
    limits: [],
    updated_at: new Date(best.mtime).toISOString(),
  };
}
