import { randomUUID } from "node:crypto";
import type { Db, Tx } from "./db/index.js";
import { Refusal } from "./refusal.js";
import { command } from "./commands/executor.js";
import { checkSchema } from "./tenancy.js";
import { newer } from "./semver.js";

/**
 * Agent CLI updates (change records agent-update-prompt, one-button-agent-updates). The daemon checks
 * for newer versions when it starts and when an agent CLI changes, and reports the outdated ones
 * (installed and latest version, whether npm installed the CLI, and whether it can update it) on
 * its claims. The person presses Update in the app; the daemon runs the update between runs. No
 * command is stored here or travels to the daemon: requests name agents only.
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- settings rows are validated JSON */
type Json = any;

/**
 * Keeps the daemon's latest report, agent by agent. Entries the schema refuses are dropped, never
 * stored. An agent the daemon names as unchecked (its check could not finish) keeps the row stored
 * for it while the installed version is unchanged, so a fresh daemon's partial check never clears
 * what was known, and never keeps an update a newer install has passed.
 */
export async function recordAgentUpdates(db: Db, raw: unknown, rawUnchecked?: unknown): Promise<void> {
  if (!Array.isArray(raw)) return;
  const list: Json[] = [];
  for (const u of raw.slice(0, 10)) {
    try {
      checkSchema("AgentUpdate.json", u);
      // Only an update: latest must be newer than installed by SemVer precedence. One row per
      // agent: a repeated agent is left out.
      if (newer(u.latest, u.installed) && !list.some((x) => x.agent === u.agent)) list.push(u);
    } catch {
      /* a malformed entry is left out */
    }
  }
  // Agent to the installed version the daemon read now, for agents whose check could not finish.
  const unchecked = new Map<string, string>();
  if (Array.isArray(rawUnchecked)) {
    for (const a of rawUnchecked.slice(0, 10)) {
      try {
        checkSchema("UncheckedAgent.json", a);
        if (typeof a.installed === "string") unchecked.set(a.agent, a.installed);
      } catch {
        /* a malformed entry keeps nothing */
      }
    }
  }
  await command(db, "runtime.report-agent-updates", async (c) => {
    if (unchecked.size > 0) {
      const prior = await c.query<{ value: string }>("select value from settings where key = 'agent_updates' for update");
      const reported = new Set(list.map((u) => u.agent));
      const kept: Json[] = prior.rows[0] ? JSON.parse(prior.rows[0].value) : [];
      // A row is kept only while its installed version is the one read now: a CLI updated (or
      // changed) since is never offered the older row's version.
      for (const u of Array.isArray(kept) ? kept : []) {
        // This check did not verify npm's provenance: the version notice stays, the command does not.
        if (!reported.has(u?.agent) && unchecked.has(u.agent) && u.installed === unchecked.get(u.agent)) {
          // Nor was the copy found again, so no Update button either.
          const { can_update: _canUpdate, ...rest } = u;
          list.push({ ...rest, npm_global: false });
        }
      }
    }
    await c.query("insert into settings (key, value) values ('agent_updates', $1) on conflict (key) do update set value = excluded.value", [JSON.stringify(list)]);
  });
}

/** What the app shows: each outdated agent the daemon last reported. */
export async function agentUpdateView(db: Db): Promise<{ agent_updates?: Json[] }> {
  const r = await db.query<{ value: string }>("select value from settings where key = 'agent_updates'");
  return r.rows[0] ? { agent_updates: JSON.parse(r.rows[0].value) } : {};
}

/* ---- Updates the person asks for (change record one-button-agent-updates) ----
 *
 * The person presses Update (or Update all) in the app. The request names agents only; the daemon
 * picks each command itself for the copy it finds (npm, Homebrew or the agent's own updater), from
 * a fixed list. It waits until the daemon holds no run: meanwhile no new run is handed to a daemon
 * that supports updates, so it is "between runs" in the plain sense. One request at a time.
 */

const AGENT_IDS = ["claude", "codex", "agy", "opencode", "grok"] as const;
const REQUEST_KEY = "agent_update_request";

/** A running update the daemon never answered for is given up after this long per agent. */
const RUNNING_LIMIT_PER_AGENT_MS = 12 * 60_000;

export interface AgentUpdateRequest {
  id: string;
  agents: string[];
  state: "waiting" | "running" | "done";
  requested_at: string;
  started_at?: string;
  finished_at?: string;
  results?: Json[];
}

async function readRequest(c: Db | Tx): Promise<AgentUpdateRequest | null> {
  const r = await c.query<{ value: string }>("select value from settings where key = $1", [REQUEST_KEY]);
  if (!r.rows[0]) return null;
  try {
    return JSON.parse(r.rows[0].value) as AgentUpdateRequest;
  } catch {
    return null;
  }
}

async function writeRequest(c: Tx, req: AgentUpdateRequest): Promise<void> {
  await c.query("insert into settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value", [REQUEST_KEY, JSON.stringify(req)]);
}

/**
 * The request as it stands now. A running one the daemon has not answered for within its limit
 * reads as done, every agent failed, so nothing waits on it forever (no timer: decided on read).
 */
export function settled(req: AgentUpdateRequest | null, now = Date.now()): AgentUpdateRequest | null {
  if (!req || req.state !== "running" || !req.started_at) return req;
  if (now - Date.parse(req.started_at) < RUNNING_LIMIT_PER_AGENT_MS * req.agents.length) return req;
  return {
    ...req,
    state: "done",
    finished_at: new Date(Date.parse(req.started_at) + RUNNING_LIMIT_PER_AGENT_MS * req.agents.length).toISOString(),
    results: req.agents.map((agent) => ({ agent, outcome: "failed", message: "Control Rod's runner did not finish this update. Restart Control Rod and try again." })),
  };
}

/** The latest request, for the app. */
export async function agentUpdateRequestView(db: Db): Promise<{ agent_update_request?: AgentUpdateRequest }> {
  const req = settled(await readRequest(db));
  return req ? { agent_update_request: req } : {};
}

/** Whether an update waits ("waiting") or runs ("running") now; null when none is open. */
export async function pendingAgentUpdate(db: Db): Promise<"waiting" | "running" | null> {
  const req = settled(await readRequest(db));
  return req && req.state !== "done" ? req.state : null;
}

/** Records the person's request. The caller has checked they are an administrator. */
export async function requestAgentUpdate(db: Db, raw: unknown): Promise<AgentUpdateRequest> {
  const list = (raw as { agents?: unknown } | null)?.agents;
  if (!Array.isArray(list) || list.length === 0 || list.length > AGENT_IDS.length || !list.every((a) => (AGENT_IDS as readonly unknown[]).includes(a))) {
    throw new Refusal(400, "invalid", `agents must name one or more of ${AGENT_IDS.join(", ")}`);
  }
  const agents = [...new Set(list as string[])];
  return command(db, "runtime.request-agent-update", async (c) => {
    await c.query("select pg_advisory_xact_lock(hashtext($1))", [REQUEST_KEY]);
    const open = settled(await readRequest(c));
    if (open && open.state !== "done") throw new Refusal(409, "update-in-progress", "An agent update is already on its way. It finishes first.");
    // Only an agent the daemon last reported with an updater it can run: a request no runner can
    // take would wait forever.
    const reported = await c.query<{ value: string }>("select value from settings where key = 'agent_updates'");
    const rows: Json[] = reported.rows[0] ? JSON.parse(reported.rows[0].value) : [];
    const runnable = new Set((Array.isArray(rows) ? rows : []).filter((u) => u?.can_update === true).map((u) => u.agent));
    const missing = agents.filter((a) => !runnable.has(a));
    if (missing.length > 0) throw new Refusal(409, "no-updater", `Control Rod's runner has no update it can run for ${missing.join(", ")} right now.`);
    const req: AgentUpdateRequest = { id: `aur_${randomUUID().replaceAll("-", "").slice(0, 20)}`, agents, state: "waiting", requested_at: new Date().toISOString() };
    await writeRequest(c, req);
    return req;
  });
}

/** Withdraws a waiting request. A running one finishes; a done one is already over. */
export async function cancelAgentUpdate(db: Db, id: string): Promise<void> {
  await command(db, "runtime.cancel-agent-update", async (c) => {
    await c.query("select pg_advisory_xact_lock(hashtext($1))", [REQUEST_KEY]);
    const req = await readRequest(c);
    if (!req || req.id !== id) throw new Refusal(404, "not-found", "No such agent update");
    if (req.state === "running") throw new Refusal(409, "update-running", "This update has started. It finishes in a few minutes.");
    if (req.state === "waiting") await c.query("delete from settings where key = $1", [REQUEST_KEY]);
  });
}

/** The daemon takes the waiting request; null when none waits. */
export async function takeAgentUpdate(db: Db): Promise<{ id: string; agents: string[] } | null> {
  return command(db, "runtime.take-agent-update", async (c) => {
    await c.query("select pg_advisory_xact_lock(hashtext($1))", [REQUEST_KEY]);
    const req = await readRequest(c);
    if (!req || req.state !== "waiting") return null;
    await writeRequest(c, { ...req, state: "running", started_at: new Date().toISOString() });
    return { id: req.id, agents: req.agents };
  });
}

/** Stores what the daemon's update did. Only the running request's own agents are kept. */
export async function recordAgentUpdateResult(db: Db, id: string, raw: unknown): Promise<void> {
  const list = (raw as { results?: unknown } | null)?.results;
  if (!Array.isArray(list)) throw new Refusal(400, "invalid", "results must be a list");
  await command(db, "runtime.report-agent-update-result", async (c) => {
    await c.query("select pg_advisory_xact_lock(hashtext($1))", [REQUEST_KEY]);
    // Settled first: a result arriving after the request was given up never rewrites what the app
    // already showed.
    const req = settled(await readRequest(c));
    if (!req || req.id !== id) throw new Refusal(404, "not-found", "No such agent update");
    if (req.state !== "running") throw new Refusal(409, "not-running", "This agent update is not running");
    const results: Json[] = [];
    for (const r of list.slice(0, AGENT_IDS.length)) {
      try {
        checkSchema("AgentUpdateResult.json", r);
        if (req.agents.includes(r.agent) && !results.some((x) => x.agent === r.agent)) results.push(r);
      } catch {
        /* a malformed entry is left out */
      }
    }
    await writeRequest(c, { ...req, state: "done", finished_at: new Date().toISOString(), results });
  });
}
