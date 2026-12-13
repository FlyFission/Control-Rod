import type { Db, Tx } from "./db/index.js";
import { command } from "./commands/executor.js";
import { Refusal } from "./refusal.js";
import { afterCommit } from "./events.js";
import { notifyRuntimes } from "./live-frames.js";

/**
 * Control room > Usage limits. The daemon reports how much of each agent subscription's limit
 * window is used, as the agent CLIs themselves recorded it (Codex's session log, Claude Code's
 * stream output). This module keeps the latest report and returns it. It keeps only the fields
 * the contract names, so nothing the CLI wrote beside them (a prompt, a token) is stored
 * (ADR 0021).
 */

/**
 * Harnesses the control room names. Ids follow Control Rod's adapters where one exists (claude,
 * codex, grok, opencode, agy) and CodexBar's provider ids otherwise; the daemon maps between them.
 */
export const PROVIDERS = [
  "claude", "codex", "gemini", "agy", "cursor", "copilot", "opencode", "opencode-go", "grok",
  "amp", "kiro", "factory", "windsurf", "kilo", "warp", "mistral", "zed", "devin",
  "openrouter", "vertexai", "bedrock", "deepseek", "qwen", "kimi", "ollama", "perplexity",
] as const;
const SOURCES = ["cli-log", "cli-stream", "codexbar", "none"] as const;
const WINDOWS = ["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet", "daily", "weekly", "monthly", "primary", "secondary", "tertiary"] as const;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const STATUSES = ["allowed", "warning", "rejected"] as const;
/** The closed set of plan names the control room shows; anything else is dropped. */
const PLANS = ["free", "go", "plus", "pro", "max", "team", "business", "enterprise", "edu"] as const;
const LOCAL_ENGINES = ["omlx", "openai-compat"] as const;
const LOCAL_STATUSES = ["online", "degraded", "offline"] as const;
const MODEL_ID = /^[a-zA-Z0-9._:/@-]{1,120}$/;
const MAX_PROVIDERS = 32;
const MAX_WINDOWS = 8;
const MAX_LOCAL_NODES = 16;

export interface UsageWindow {
  id: (typeof WINDOWS)[number];
  window_minutes?: number;
  used_percent: number;
  resets_at?: string;
  observed_at?: string;
  status?: (typeof STATUSES)[number];
}

export interface UsageProvider {
  id: (typeof PROVIDERS)[number];
  source: (typeof SOURCES)[number];
  observed_at?: string;
  plan?: string;
  windows: UsageWindow[];
}

export interface UsageEngine {
  id: "codexbar";
  found: boolean;
  version?: string;
}

export interface UsageCostSummary {
  source: "codexbar";
  currency: "USD";
  today_usd?: number;
  last_30d_usd?: number;
  cache_read_ratio?: number;
  observed_at?: string;
}

export interface LocalInferenceNode {
  engine: (typeof LOCAL_ENGINES)[number];
  status: (typeof LOCAL_STATUSES)[number];
  model_id?: string;
  tg_tps?: number;
  pp_tps?: number;
  ttft_ms?: number;
  kv_cache_hit_ratio?: number;
  memory_mb?: number;
  active_streams?: number;
  baseline_tg_tps?: number;
  observed_at?: string;
}

export interface LocalInferenceReport {
  read_at: string;
  nodes: LocalInferenceNode[];
}

export interface ProviderPause {
  provider_id: string;
  paused: true;
  paused_at: string;
  auto_resume_at_reset: boolean;
  resets_at?: string;
}

export interface UsageLimitSnapshotPoint {
  provider_id: string;
  window_id: (typeof WINDOWS)[number];
  used_percent: number;
  window_minutes?: number;
  resets_at?: string;
  observed_at?: string;
  recorded_at: string;
}

export interface UsageLimitsView {
  reported: boolean;
  read_at?: string;
  engine?: UsageEngine;
  providers: UsageProvider[];
  cost_summary?: UsageCostSummary;
  local_inference?: LocalInferenceReport;
  paused_providers?: ProviderPause[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : undefined);
const nonNegFinite = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const unitInterval = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1 ? v : undefined);

const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-](\d{2}):(\d{2}))$/;

/**
 * An RFC 3339 time with an explicit offset (Z or +-HH:MM), returned in the API's own ISO form;
 * anything else is dropped. Impossible calendar dates (Feb 30) are dropped, not normalized.
 */
function cleanTime(v: unknown): string | undefined {
  if (typeof v !== "string" || v.length > 40) return undefined;
  const m = RFC3339.exec(v);
  if (!m) return undefined;
  const [y, mo, d, h, mi, sec] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  if (h > 23 || mi > 59 || sec > 59) return undefined;
  if (m[8] !== undefined && (Number(m[8]) > 23 || Number(m[9]) > 59)) return undefined;
  // Calendar check on the components themselves: Date.UTC would remap years 0-99 to 19xx.
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const dim = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  if (mo < 1 || mo > 12 || d < 1 || d > (dim as number)) return undefined;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return undefined;
  const iso = new Date(t).toISOString();
  // A UTC-normalized year outside 0000-9999 would be a six-digit year the read path drops.
  return /^\d{4}-/.test(iso) ? iso : undefined;
}

function cleanWindow(v: unknown): UsageWindow | undefined {
  if (!isRecord(v)) return undefined;
  const id = oneOf(WINDOWS, v.id);
  const used = v.used_percent;
  if (!id || typeof used !== "number" || !Number.isFinite(used) || used < 0 || used > 100) return undefined;
  const out: UsageWindow = { id, used_percent: used };
  const minutes = v.window_minutes;
  if (Number.isInteger(minutes) && (minutes as number) >= 1 && (minutes as number) <= 60000) out.window_minutes = minutes as number;
  const resets = cleanTime(v.resets_at);
  if (resets) out.resets_at = resets;
  const seen = cleanTime(v.observed_at);
  if (seen) out.observed_at = seen;
  const status = oneOf(STATUSES, v.status);
  if (status) out.status = status;
  return out;
}

/**
 * Strict mode (a daemon report): any malformed provider or window makes the whole report invalid.
 * Lenient mode (reading back what is stored): bad entries are skipped.
 */
function cleanProvider(v: unknown, strict = false): UsageProvider | undefined {
  if (!isRecord(v)) return undefined;
  const id = oneOf(PROVIDERS, v.id);
  const source = oneOf(SOURCES, v.source);
  if (!id || !source) return undefined;
  if (strict && (!Array.isArray(v.windows) || v.windows.length > MAX_WINDOWS)) return undefined;
  const windows: UsageWindow[] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(v.windows) ? v.windows.slice(0, MAX_WINDOWS) : []) {
    const w = cleanWindow(item);
    if (!w) {
      if (strict) return undefined;
      continue;
    }
    // Windows of a "none" provider are validated, then discarded.
    if (source === "none" || seen.has(w.id)) continue;
    seen.add(w.id);
    windows.push(w);
  }
  const out: UsageProvider = { id, source, windows };
  const observed = cleanTime(v.observed_at);
  if (observed) out.observed_at = observed;
  const plan = oneOf(PLANS, v.plan);
  if (plan) out.plan = plan;
  return out;
}

function cleanProviders(raw: unknown, strict = false): UsageProvider[] | undefined {
  const out: UsageProvider[] = [];
  const seen = new Set<string>();
  if (strict && (!Array.isArray(raw) || raw.length > MAX_PROVIDERS)) return undefined;
  for (const item of Array.isArray(raw) ? raw.slice(0, MAX_PROVIDERS) : []) {
    const p = cleanProvider(item, strict);
    if (!p) {
      if (strict) return undefined;
      continue;
    }
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out;
}

function cleanEngine(v: unknown): UsageEngine | undefined {
  if (!isRecord(v) || v.id !== "codexbar" || typeof v.found !== "boolean") return undefined;
  const out: UsageEngine = { id: "codexbar", found: v.found };
  if (typeof v.version === "string" && VERSION.test(v.version)) out.version = v.version;
  return out;
}

function cleanCostSummary(v: unknown): UsageCostSummary | undefined {
  if (!isRecord(v) || v.source !== "codexbar" || v.currency !== "USD") return undefined;
  const out: UsageCostSummary = { source: "codexbar", currency: "USD" };
  const today = nonNegFinite(v.today_usd);
  if (today !== undefined) out.today_usd = today;
  const last30d = nonNegFinite(v.last_30d_usd);
  if (last30d !== undefined) out.last_30d_usd = last30d;
  const cacheRatio = unitInterval(v.cache_read_ratio);
  if (cacheRatio !== undefined) out.cache_read_ratio = cacheRatio;
  const observed = cleanTime(v.observed_at);
  if (observed) out.observed_at = observed;
  return out;
}

function cleanLocalNode(v: unknown): LocalInferenceNode | undefined {
  if (!isRecord(v)) return undefined;
  const engine = oneOf(LOCAL_ENGINES, v.engine);
  const status = oneOf(LOCAL_STATUSES, v.status);
  if (!engine || !status) return undefined;
  const out: LocalInferenceNode = { engine, status };
  if (typeof v.model_id === "string" && MODEL_ID.test(v.model_id)) out.model_id = v.model_id;
  const tgTps = nonNegFinite(v.tg_tps);
  if (tgTps !== undefined) out.tg_tps = tgTps;
  const ppTps = nonNegFinite(v.pp_tps);
  if (ppTps !== undefined) out.pp_tps = ppTps;
  const ttftMs = nonNegFinite(v.ttft_ms);
  if (ttftMs !== undefined) out.ttft_ms = ttftMs;
  const kvRatio = unitInterval(v.kv_cache_hit_ratio);
  if (kvRatio !== undefined) out.kv_cache_hit_ratio = kvRatio;
  const memoryMb = nonNegFinite(v.memory_mb);
  if (memoryMb !== undefined) out.memory_mb = memoryMb;
  if (typeof v.active_streams === "number" && Number.isInteger(v.active_streams) && v.active_streams >= 0) {
    out.active_streams = v.active_streams;
  }
  const baselineTgTps = nonNegFinite(v.baseline_tg_tps);
  if (baselineTgTps !== undefined) out.baseline_tg_tps = baselineTgTps;
  const observed = cleanTime(v.observed_at);
  if (observed) out.observed_at = observed;
  return out;
}

function cleanLocalInference(v: unknown): LocalInferenceReport | undefined {
  if (!isRecord(v) || !Array.isArray(v.nodes)) return undefined;
  const readAt = cleanTime(v.read_at);
  if (!readAt) return undefined;
  const nodes: LocalInferenceNode[] = [];
  for (const item of v.nodes.slice(0, MAX_LOCAL_NODES)) {
    const n = cleanLocalNode(item);
    if (n) nodes.push(n);
  }
  return { read_at: readAt, nodes };
}

const SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;

/** Keeps the daemon's latest usage-limit report. Fields outside the contract are not stored. */
export async function recordUsageLimits(db: Db, raw: unknown): Promise<void> {
  if (!isRecord(raw)) return;
  // A report without a valid read time and a providers array is malformed: keep the previous one.
  const readAt = cleanTime(raw.read_at);
  if (!readAt || !Array.isArray(raw.providers)) return;
  const engine = cleanEngine(raw.engine);
  const providers = cleanProviders(raw.providers, true);
  if (!providers) return;
  const costSummary = cleanCostSummary(raw.cost_summary);
  const localInference = cleanLocalInference(raw.local_inference);
  const value = JSON.stringify({
    read_at: readAt,
    ...(engine ? { engine } : {}),
    providers,
    ...(costSummary ? { cost_summary: costSummary } : {}),
    ...(localInference ? { local_inference: localInference } : {}),
  });
  await command(db, "runtime.report-status", async (c) => {
    await c.query(
      "insert into settings (key, value) values ('usage_limits', $1) on conflict (key) do update set value = excluded.value",
      [value],
    );

    const lastRows = (
      await c.query<{ provider_id: string; window_id: string; used_percent: number; recorded_at: Date }>(
        `select distinct on (provider_id, window_id)
           provider_id, window_id, used_percent, recorded_at
         from usage_limit_snapshots
         order by provider_id, window_id, recorded_at desc`,
      )
    ).rows;
    const lastByKey = new Map(lastRows.map((r) => [`${r.provider_id}:${r.window_id}`, r]));
    const nowMs = Date.now();

    for (const p of providers) {
      if (p.source === "none") continue;
      for (const w of p.windows) {
        const last = lastByKey.get(`${p.id}:${w.id}`);
        const changed = !last || last.used_percent !== w.used_percent;
        const elapsed = !last || nowMs - new Date(last.recorded_at).getTime() >= SNAPSHOT_INTERVAL_MS;
        if (changed || elapsed) {
          await c.query(
            `insert into usage_limit_snapshots
               (provider_id, window_id, used_percent, window_minutes, resets_at, observed_at)
             values ($1, $2, $3, $4, $5, $6)`,
            [
              p.id,
              w.id,
              w.used_percent,
              w.window_minutes ?? null,
              w.resets_at ?? null,
              w.observed_at ?? null,
            ],
          );
        }
      }
    }

    await c.query("delete from usage_limit_snapshots where recorded_at < now() - interval '30 days'");
    const resumed = await c.query(
      "delete from provider_pauses where auto_resume_at_reset = true and resets_at is not null and resets_at <= now()",
    );
    // A pause that ended at its reset: open views read the limits again (the runtimes frame covers usage-limits).
    if (resumed.rowCount) afterCommit(c, notifyRuntimes);
  });
}

async function listPausedProviders(q: Pick<Db, "query">): Promise<ProviderPause[]> {
  const rows = (
    await q.query<{
      provider_id: string;
      paused_at: Date;
      auto_resume_at_reset: boolean;
      resets_at: Date | null;
    }>(
      `select provider_id, paused_at, auto_resume_at_reset, resets_at
       from provider_pauses
       where not (auto_resume_at_reset = true and resets_at is not null and resets_at <= now())
       order by paused_at desc, provider_id asc`,
    )
  ).rows;
  return rows.map((r) => ({
    provider_id: r.provider_id,
    paused: true as const,
    paused_at: new Date(r.paused_at).toISOString(),
    auto_resume_at_reset: r.auto_resume_at_reset,
    ...(r.resets_at ? { resets_at: new Date(r.resets_at).toISOString() } : {}),
  }));
}

export async function usageLimitsView(db: Db): Promise<UsageLimitsView> {
  const [rowResult, paused] = await Promise.all([
    db.query<{ value: string }>("select value from settings where key = 'usage_limits'"),
    listPausedProviders(db),
  ]);
  const pausedProp = paused.length > 0 ? { paused_providers: paused } : {};
  // The claim's own rule (exhaustedAgents), so the board says what dispatch will do.
  const usedUp = [...(await exhaustedAgents(db))].slice(0, 32).map(([agent, until]) => ({ agent, until: new Date(until).toISOString() }));
  const row = rowResult.rows[0];
  if (!row) return { reported: false, providers: [], ...pausedProp };
  let stored: unknown;
  try {
    stored = JSON.parse(row.value);
  } catch {
    return { reported: false, providers: [], ...pausedProp };
  }
  if (!isRecord(stored)) return { reported: false, providers: [], ...pausedProp };
  const readAt = cleanTime(stored.read_at);
  const engine = cleanEngine(stored.engine);
  const costSummary = cleanCostSummary(stored.cost_summary);
  const localInference = cleanLocalInference(stored.local_inference);
  return {
    reported: true,
    ...(readAt ? { read_at: readAt } : {}),
    ...(engine ? { engine } : {}),
    providers: cleanProviders(stored.providers) ?? [],
    ...(costSummary ? { cost_summary: costSummary } : {}),
    ...(localInference ? { local_inference: localInference } : {}),
    ...pausedProp,
    ...(usedUp.length > 0 ? { used_up: usedUp } : {}),
  };
}

export async function usageLimitsHistory(
  db: Db,
  query: { provider?: string; window?: string; hours?: number | string },
): Promise<{ points: UsageLimitSnapshotPoint[] }> {
  let hours = 24;
  if (query.hours !== undefined && query.hours !== "") {
    const parsed = Number(query.hours);
    if (!Number.isFinite(parsed)) throw new Refusal(400, "invalid", "hours must be a number");
    hours = Math.min(720, Math.max(1, Math.round(parsed)));
  }

  let provider: string | undefined;
  if (query.provider !== undefined && query.provider !== "") {
    provider = oneOf(PROVIDERS, query.provider);
    if (!provider) throw new Refusal(400, "invalid", `Unknown provider: ${query.provider}`);
  }

  let windowId: string | undefined;
  if (query.window !== undefined && query.window !== "") {
    windowId = oneOf(WINDOWS, query.window);
    if (!windowId) throw new Refusal(400, "invalid", `Unknown window: ${query.window}`);
  }

  const conditions = ["recorded_at >= now() - ($1::int * interval '1 hour')"];
  const params: unknown[] = [hours];
  if (provider) {
    params.push(provider);
    conditions.push(`provider_id = $${params.length}`);
  }
  if (windowId) {
    params.push(windowId);
    conditions.push(`window_id = $${params.length}`);
  }

  const rows = (
    await db.query<{
      provider_id: string;
      window_id: (typeof WINDOWS)[number];
      used_percent: number;
      window_minutes: number | null;
      resets_at: Date | null;
      observed_at: Date | null;
      recorded_at: Date;
    }>(
      `select provider_id, window_id, used_percent, window_minutes, resets_at, observed_at, recorded_at
       from usage_limit_snapshots
       where ${conditions.join(" and ")}
       order by recorded_at asc, id asc`,
      params,
    )
  ).rows;

  return {
    points: rows.map((r) => ({
      provider_id: r.provider_id,
      window_id: r.window_id,
      used_percent: r.used_percent,
      ...(r.window_minutes !== null ? { window_minutes: r.window_minutes } : {}),
      ...(r.resets_at ? { resets_at: new Date(r.resets_at).toISOString() } : {}),
      ...(r.observed_at ? { observed_at: new Date(r.observed_at).toISOString() } : {}),
      recorded_at: new Date(r.recorded_at).toISOString(),
    })),
  };
}

/**
 * A pause stops new runs on a provider for the whole installation, so only an administrator sets or
 * clears one (the same test as other install-wide settings). app.ts passes that test in, so this
 * module does not import admin.ts, which imports work.ts, which imports this module.
 */
export async function pauseUsageProvider(
  db: Db,
  providerId: string,
  rawBody: unknown,
  /** Checks, inside the command, that the caller may change an install-wide setting (admin.ts authorizeInstallSetting). */
  authorize: (c: Tx) => Promise<void>,
): Promise<ProviderPause> {
  const provider = oneOf(PROVIDERS, providerId);
  if (!provider) throw new Refusal(400, "invalid", `Unknown provider: ${providerId}`);

  const body = isRecord(rawBody) ? rawBody : {};
  if (body.auto_resume_at_reset !== undefined && typeof body.auto_resume_at_reset !== "boolean") {
    throw new Refusal(400, "invalid", "auto_resume_at_reset must be a boolean");
  }
  const autoResume = body.auto_resume_at_reset ?? true;

  let resetsAt: string | null = null;
  if (body.resets_at !== undefined && body.resets_at !== null) {
    const cleaned = cleanTime(body.resets_at);
    if (!cleaned) throw new Refusal(400, "invalid", "resets_at must be an RFC 3339 timestamp with offset");
    resetsAt = cleaned;
  }

  return command(db, "usage.pause-provider", async (c) => {
    await authorize(c);
    // Every open view of the limits (other tabs, other admins) reads them again once this commits.
    afterCommit(c, notifyRuntimes);
    const row = (
      await c.query<{
        provider_id: string;
        paused_at: Date;
        auto_resume_at_reset: boolean;
        resets_at: Date | null;
      }>(
        `insert into provider_pauses (provider_id, paused_at, auto_resume_at_reset, resets_at)
         values ($1, now(), $2, $3)
         on conflict (provider_id) do update set
           paused_at = now(),
           auto_resume_at_reset = excluded.auto_resume_at_reset,
           resets_at = excluded.resets_at
         returning provider_id, paused_at, auto_resume_at_reset, resets_at`,
        [provider, autoResume, resetsAt],
      )
    ).rows[0]!;
    return {
      provider_id: row.provider_id,
      paused: true as const,
      paused_at: new Date(row.paused_at).toISOString(),
      auto_resume_at_reset: row.auto_resume_at_reset,
      ...(row.resets_at ? { resets_at: new Date(row.resets_at).toISOString() } : {}),
    };
  });
}

export async function unpauseUsageProvider(
  db: Db,
  providerId: string,
  /** Checks, inside the command, that the caller may change an install-wide setting (admin.ts authorizeInstallSetting). */
  authorize: (c: Tx) => Promise<void>,
): Promise<{ provider_id: string; paused: false }> {
  const provider = oneOf(PROVIDERS, providerId);
  if (!provider) throw new Refusal(400, "invalid", `Unknown provider: ${providerId}`);

  await command(db, "usage.unpause-provider", async (c) => {
    await authorize(c);
    afterCommit(c, notifyRuntimes);
    await c.query("delete from provider_pauses where provider_id = $1", [provider]);
  });
  return { provider_id: provider, paused: false };
}

/**
 * Windows that limit the whole subscription. A per-model window (Claude's seven_day_opus or
 * seven_day_sonnet) or an unnamed third one (tertiary) limits only part of it, so it holds nothing.
 */
const WHOLE_WINDOWS: ReadonlySet<string> = new Set(["five_hour", "seven_day", "primary", "secondary", "daily", "weekly", "monthly"]);

/** Plain names for the agents the control room can hold work for. */
const AGENT_NAMES: Readonly<Record<string, string>> = { claude: "Claude", codex: "Codex", agy: "Antigravity", grok: "Grok" };

/**
 * Agents whose last reading says a whole-subscription window is used up (the vendor's own
 * "rejected", or 100 percent when the vendor sent no status), mapped to when the last such window resets. A window without a reset
 * time, or one whose reset has passed, holds nothing: a reading is not renewed while no run uses
 * the agent, so time alone releases the hold.
 */
export async function exhaustedAgents(q: Pick<Db, "query">, at: number = Date.now()): Promise<Map<string, string>> {
  const row = (await q.query<{ value: string }>("select value from settings where key = 'usage_limits'")).rows[0];
  const out = new Map<string, string>();
  if (!row) return out;
  let stored: unknown;
  try {
    stored = JSON.parse(row.value);
  } catch {
    return out;
  }
  if (!isRecord(stored)) return out;
  for (const p of cleanProviders(stored.providers) ?? []) {
    for (const w of p.windows) {
      if (!WHOLE_WINDOWS.has(w.id) || !w.resets_at || Date.parse(w.resets_at) <= at) continue;
      // The vendor's own status decides when it sent one; the percent alone only when it did not.
      if (w.status ? w.status !== "rejected" : w.used_percent < 100) continue;
      const seen = out.get(p.id);
      if (!seen || Date.parse(w.resets_at) > Date.parse(seen)) out.set(p.id, w.resets_at);
    }
  }
  return out;
}

/**
 * What a card held for a used-up limit says, in plain words. A held check also names the one step
 * that moves it sooner (#400): it is held only while no other independent agent is ready, and the
 * claim hands it to one as soon as one is.
 */
export function usageHoldReason(agent: string, resetsAt: string, check = false): string {
  const iso = new Date(resetsAt).toISOString();
  const name = AGENT_NAMES[agent] ?? agent;
  const when = `at ${iso.slice(11, 16)} UTC on ${iso.slice(0, 10)}`;
  if (check) return `${name}'s usage limit is used up, so this check waits until it resets, ${when}. To have it checked sooner, open Setup and get another agent ready.`;
  return `${name}'s usage limit is used up. This card starts on its own when it resets, ${when}.`;
}

export interface ControlRoomSummary {
  read_at: string;
  scram: { active: boolean; drill: boolean; scope?: string };
  waiting_on_you: number;
  active_runs: number;
  held_cards: number;
  lowest_reserve?: {
    provider_id: string;
    window_id: string;
    remaining_percent: number;
    resets_at?: string;
  };
  providers: UsageProvider[];
  local_inference?: LocalInferenceReport;
}

export async function controlRoomSummary(
  db: Db,
  orgId: string,
  deps: {
    waitingOnYou: number;
    activeRunsCount: number;
    scram: { active: boolean; drill: boolean; scope?: string };
  },
): Promise<ControlRoomSummary> {
  const [limits, heldRow] = await Promise.all([
    usageLimitsView(db),
    db.query<{ count: number }>(
      `select count(*)::int as count
       from runs r
       join object_owners o on o.object_kind = 'run' and o.object_id = r.id and o.org_id = $1
       where r.status = 'queued' and r.body ? 'waiting_cause'`,
      [orgId],
    ),
  ]);

  let lowestReserve: ControlRoomSummary["lowest_reserve"];
  for (const p of limits.providers) {
    if (p.source === "none") continue;
    for (const w of p.windows) {
      const remaining = Math.max(0, Math.min(100, Number((100 - w.used_percent).toFixed(2))));
      if (!lowestReserve || remaining < lowestReserve.remaining_percent) {
        lowestReserve = {
          provider_id: p.id,
          window_id: w.id,
          remaining_percent: remaining,
          ...(w.resets_at ? { resets_at: w.resets_at } : {}),
        };
      }
    }
  }

  return {
    read_at: limits.read_at ?? new Date().toISOString(),
    scram: deps.scram,
    waiting_on_you: deps.waitingOnYou,
    active_runs: deps.activeRunsCount,
    held_cards: heldRow.rows[0]?.count ?? 0,
    ...(lowestReserve ? { lowest_reserve: lowestReserve } : {}),
    providers: limits.providers,
    ...(limits.local_inference ? { local_inference: limits.local_inference } : {}),
  };
}

