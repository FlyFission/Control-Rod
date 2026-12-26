// Reads `GET /control-room/summary` as the contract in spec/api.tsp defines it (providers carry
// raw usage windows, the lowest reserve carries `remaining_percent`, local inference is a node
// report) and derives the per-provider reserve, tone and pace the tray and its alerts show.
// The judging rules mirror apps/web/src/lib/usage-limits.ts so the tray and the control room agree.
import type {
  ControlRoomLocalInference,
  ControlRoomLowestReserve,
  ControlRoomProviderSummary,
  ControlRoomSummary,
} from "./notifications.js";

/** One usage window, as `UsageWindow` in spec/api.tsp. */
export interface WireUsageWindow {
  id: string;
  window_minutes?: number;
  used_percent: number;
  resets_at?: string;
  observed_at?: string;
  status?: "allowed" | "warning" | "rejected";
}

/** One provider, as `UsageProvider` in spec/api.tsp. */
export interface WireUsageProvider {
  id: string;
  source: "cli-log" | "cli-stream" | "codexbar" | "none";
  observed_at?: string;
  plan?: string;
  windows: WireUsageWindow[];
}

/** One local inference node, as `LocalInferenceNode` in spec/api.tsp. */
export interface WireLocalInferenceNode {
  engine: string;
  status: "online" | "degraded" | "offline";
  model_id?: string;
  tg_tps?: number;
  pp_tps?: number;
  ttft_ms?: number;
  kv_cache_hit_ratio?: number;
  memory_mb?: number;
  active_streams?: number;
}

/** `ControlRoomSummary` as the API returns it (spec/api.tsp). */
export interface WireControlRoomSummary {
  read_at: string;
  scram: { active: boolean; drill: boolean; scope?: string };
  waiting_on_you: number;
  active_runs: number;
  held_cards: number;
  lowest_reserve?: { provider_id: string; window_id: string; remaining_percent: number; resets_at?: string };
  providers: WireUsageProvider[];
  local_inference?: { read_at: string; nodes: WireLocalInferenceNode[] };
}

export const LOW_AT = 20;
export const CRITICAL_AT = 5;

type Tone = "ok" | "needs" | "stuck";

interface Reading {
  /** Percent left, 0..100; a refused window counts as zero. */
  left: number;
  tone: Tone;
  /** The window has reset since the reading was taken, so the reading no longer holds. */
  stale: boolean;
  /** Milliseconds from the reading to the reset; null when unknown. */
  paceLeftMs: number | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const finite = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);

function readWindow(w: WireUsageWindow, nowMs: number, observedAt: string | undefined): Reading {
  const raw = clamp(Math.round(100 - w.used_percent), 0, 100);
  const resetMs = w.resets_at ? Date.parse(w.resets_at) : NaN;
  const known = Number.isFinite(resetMs);
  const stale = known && resetMs <= nowMs;
  const seen = observedAt ? Date.parse(observedAt) : NaN;
  const paceAt = Number.isFinite(seen) ? Math.min(seen, nowMs) : nowMs;
  const paceLeftMs = known ? Math.max(0, resetMs - paceAt) : null;
  const rejected = w.status === "rejected";
  const left = rejected ? 0 : raw;
  let tone: Tone = "ok";
  if (rejected || left <= CRITICAL_AT) tone = "stuck";
  else if (left <= LOW_AT || w.status === "warning") tone = "needs";
  return { left, tone, stale, paceLeftMs };
}

/** True when, at the pace so far, the window runs out at least a minute before it resets. */
function aheadOfPace(w: WireUsageWindow, r: Reading): boolean {
  if (r.stale || r.paceLeftMs === null || !w.window_minutes) return false;
  const windowMs = w.window_minutes * 60_000;
  const elapsed = windowMs - r.paceLeftMs;
  if (elapsed < windowMs * 0.05 || w.used_percent <= 0 || r.left <= 0) return false;
  const outAfter = (r.left / w.used_percent) * elapsed;
  return r.paceLeftMs - outAfter >= 60_000;
}

function cleanWindow(v: unknown): WireUsageWindow | null {
  if (!isRecord(v)) return null;
  const used = finite(v.used_percent);
  const id = str(v.id);
  if (used === undefined || !id) return null;
  const out: WireUsageWindow = { id, used_percent: used };
  const minutes = finite(v.window_minutes);
  if (minutes !== undefined && minutes > 0) out.window_minutes = minutes;
  const resets = str(v.resets_at);
  if (resets) out.resets_at = resets;
  const observed = str(v.observed_at);
  if (observed) out.observed_at = observed;
  if (v.status === "allowed" || v.status === "warning" || v.status === "rejected") out.status = v.status;
  return out;
}

interface ProviderJudgement {
  summary: ControlRoomProviderSummary;
  lowest: ControlRoomLowestReserve | null;
}

function judgeProvider(p: Record<string, unknown>, readAt: string | undefined, nowMs: number): ProviderJudgement | null {
  const id = str(p.id);
  if (!id) return null;
  const providerObserved = str(p.observed_at) ?? readAt;
  const windows = p.source === "none" || !Array.isArray(p.windows) ? [] : p.windows.map(cleanWindow).filter((w) => w !== null);

  let lowest: ControlRoomLowestReserve | null = null;
  let tone: Tone = "ok";
  for (const w of windows) {
    const r = readWindow(w, nowMs, w.observed_at ?? providerObserved);
    if (r.stale) continue;
    if (r.tone === "stuck" || (r.tone === "needs" && tone === "ok")) tone = r.tone;
    if (!lowest || r.left < lowest.left_percent) {
      lowest = {
        provider_id: id,
        window_id: w.id,
        left_percent: r.left,
        ...(w.resets_at ? { resets_at: w.resets_at } : {}),
        tone: r.tone,
        ahead_of_pace: aheadOfPace(w, r),
      };
    }
  }

  return {
    summary: {
      id,
      left_percent: lowest ? lowest.left_percent : null,
      ...(lowest?.resets_at ? { resets_at: lowest.resets_at } : {}),
      tone: lowest ? tone : "ok",
      paused: false,
    },
    lowest,
  };
}

function cleanLocalInference(v: unknown): ControlRoomLocalInference | undefined {
  if (!isRecord(v) || !Array.isArray(v.nodes)) return undefined;
  const nodes = v.nodes.filter(isRecord);
  // The tray shows one generator: the first online node, else the first degraded, else the first.
  const node =
    nodes.find((n) => n.status === "online") ?? nodes.find((n) => n.status === "degraded") ?? nodes[0];
  if (!node) return undefined;
  const engine = str(node.engine);
  const status = str(node.status);
  if (!engine || !status) return undefined;
  const out: ControlRoomLocalInference = { engine, status };
  const model = str(node.model_id);
  if (model) out.model_id = model;
  for (const key of ["tg_tps", "pp_tps", "ttft_ms", "kv_cache_hit_ratio", "memory_mb", "active_streams"] as const) {
    const n = finite(node[key]);
    if (n !== undefined) out[key] = n;
  }
  return out;
}

/**
 * Turns the API's summary into the tray's view of it, or null when the payload is not a summary
 * (the tray then fails closed to Offline). Providers are judged by their lowest live window, a
 * refused window counting as zero and a window that has already reset not counting at all.
 */
export function normalizeControlRoomSummary(raw: unknown, nowMs: number = Date.now()): ControlRoomSummary | null {
  if (!isRecord(raw) || typeof raw.read_at !== "string" || !isRecord(raw.scram)) return null;
  const readAt = raw.read_at;

  const providers: ControlRoomProviderSummary[] = [];
  let lowest: ControlRoomLowestReserve | undefined;
  for (const p of Array.isArray(raw.providers) ? raw.providers : []) {
    if (!isRecord(p)) continue;
    const judged = judgeProvider(p, readAt, nowMs);
    if (!judged) continue;
    providers.push(judged.summary);
    if (judged.lowest && (!lowest || judged.lowest.left_percent < lowest.left_percent)) lowest = judged.lowest;
  }

  const count = (v: unknown) => Math.max(0, Math.round(finite(v) ?? 0));
  const localInference = cleanLocalInference(raw.local_inference);
  return {
    read_at: readAt,
    scram: { active: raw.scram.active === true, drill: raw.scram.drill === true },
    waiting_on_you: count(raw.waiting_on_you),
    active_runs: count(raw.active_runs),
    held_cards: count(raw.held_cards),
    ...(lowest ? { lowest_reserve: lowest } : {}),
    providers,
    ...(localInference ? { local_inference: localInference } : {}),
  };
}
