import { createHash } from "node:crypto";
import type { Tx } from "./db/index.js";
import { afterCommit, bus } from "./events.js";

/**
 * Ephemeral frames on the event stream that carry data, so an open view updates from the frame
 * instead of reading again. None is written to the sealed `events` table, and none has an SSE id:
 * each carries its own per-run cursor (a log line count, an event sequence), so a view that missed
 * one sees the gap at the next frame or heartbeat and reads again. Every frame names the
 * organization that owns both the run and its subject, the same rule the reads it stands in for
 * apply (run-reads.ts OWNED_RUNS); the stream drops a frame for any other organization and strips
 * the organization before writing it. Payloads hold only stored, masked text, masked once more the
 * way the reads mask on the way out.
 */

/** New lines stored in a run's log. `from` is the run's line count before them, `total` after. */
export interface RunLogNotice {
  orgId: string;
  runId: string;
  packageId: string;
  from: number;
  total: number;
  /** Lines in the stored log after this batch, the trim marker included. */
  stored: number;
  /** The stored log starts with the trim marker; then `marker` is that line. */
  marker?: string;
  /** The stored, masked lines; left out when the batch is too large for a frame (the view reads again). */
  lines?: string[];
}

export const RUN_LOG_EVENT = "run-log";
/** Runtimes, agent updates or usage readings changed: views showing them read again. Installation-wide, like GET /runtimes' report. */
export const RUNTIMES_EVENT = "runtimes";

/** Above this many bytes of lines a log frame carries no lines, only the cursor, and the view reads the log. */
export const RUN_LOG_FRAME_MAX_BYTES = 256 * 1024;
/** Above this many bytes of events an activity frame carries none, and the view reads the events. */
export const RUN_EVENTS_FRAME_MAX_BYTES = 64 * 1024;

/** What the heartbeat reports of one live run, so a view that missed a frame finds out within a beat. */
export interface LiveRunCursor {
  orgId: string;
  runId: string;
  packageId: string;
  log: number;
  events: number;
  at: number;
}

/** Runs that logged recently, by id: the cursors the heartbeat carries. In memory only; a restart starts empty. */
const liveRuns = new Map<string, LiveRunCursor>();
/** A run that has not logged for this long is left out of heartbeats (its daemon heartbeats every lease / 3). */
export const LIVE_RUN_FORGET_MS = 5 * 60_000;

function touchRun(orgId: string, runId: string, packageId: string, change: { log?: number; events?: number }) {
  const held = liveRuns.get(runId) ?? { orgId, runId, packageId, log: 0, events: 0, at: 0 };
  if (change.log !== undefined) held.log = Math.max(held.log, change.log);
  if (change.events !== undefined) held.events = Math.max(held.events, change.events);
  held.at = Date.now();
  liveRuns.set(runId, held);
}

/** The cursors of one organization's recently active runs, for its streams' heartbeats. */
export function liveRunCursors(orgId: string, now = Date.now()): { runId: string; packageId: string; log: number; events: number }[] {
  const out: { runId: string; packageId: string; log: number; events: number }[] = [];
  for (const [id, r] of liveRuns) {
    if (now - r.at > LIVE_RUN_FORGET_MS) {
      liveRuns.delete(id);
      continue;
    }
    if (r.orgId === orgId) out.push({ runId: r.runId, packageId: r.packageId, log: r.log, events: r.events });
  }
  return out;
}

/** Forgets every cursor (tests). */
export function resetLiveRuns(): void {
  liveRuns.clear();
}

/** Schedules a log frame for after commit, and notes the run's new cursor. */
export function notifyRunLog(c: Tx, notice: RunLogNotice): void {
  afterCommit(c, () => {
    touchRun(notice.orgId, notice.runId, notice.packageId, { log: notice.total });
    bus.emit(RUN_LOG_EVENT, notice);
  });
}

/** Notes an event sequence for the heartbeat (the run-activity frame itself is sent by events.ts). */
export function noteRunEvents(c: Tx, orgId: string, runId: string, packageId: string, maxSeq: number): void {
  afterCommit(c, () => touchRun(orgId, runId, packageId, { events: maxSeq }));
}

/* ---------- the daemon's report and presence ---------- */

let reportPrint: string | undefined;
let lastClaimAt: number | undefined;
let lastRuntimesNotice = 0;
let trailing: ReturnType<typeof setTimeout> | undefined;
/** At most one runtimes frame this often from a changing report; a trailing one follows, so the last change is never missed. */
export const RUNTIMES_NOTICE_MIN_MS = 10_000;
/** A claim after this long a silence brings the daemon back: views are told at once (the web app calls it silent after 20 s). */
export const DAEMON_RETURN_MS = 15_000;

function emitRuntimes() {
  lastRuntimesNotice = Date.now();
  if (trailing !== undefined) clearTimeout(trailing);
  trailing = undefined;
  bus.emit(RUNTIMES_EVENT, { at: new Date(lastRuntimesNotice).toISOString() });
}

/** Tells views the runtimes changed now (an agent update was asked for, taken, finished or cancelled). */
export function notifyRuntimes(): void {
  emitRuntimes();
}

function throttledRuntimes() {
  const wait = lastRuntimesNotice + RUNTIMES_NOTICE_MIN_MS - Date.now();
  if (wait <= 0) return emitRuntimes();
  if (trailing === undefined) {
    trailing = setTimeout(emitRuntimes, wait);
    trailing.unref?.();
  }
}

/**
 * Called on every claim with what the daemon reported beside it. A report that differs from the
 * last one (runtimes, subscriptions, usage readings, agent updates) sends a runtimes frame, at most
 * once per RUNTIMES_NOTICE_MIN_MS; a daemon that comes back after a silence sends one at once.
 */
export function noteDaemonClaim(report: unknown, now = Date.now()): void {
  const returned = lastClaimAt === undefined || now - lastClaimAt > DAEMON_RETURN_MS;
  lastClaimAt = now;
  const print = createHash("sha256").update(JSON.stringify(report ?? null)).digest("hex");
  const changed = print !== reportPrint;
  reportPrint = print;
  if (returned) emitRuntimes();
  else if (changed) throttledRuntimes();
}

/** When the daemon last claimed, as the heartbeat reports it (installation-wide, like GET /runtimes' reported_at). */
export function daemonSeenAt(): string | undefined {
  return lastClaimAt === undefined ? undefined : new Date(lastClaimAt).toISOString();
}

/** Back to a fresh process (tests). */
export function resetDaemonPresence(): void {
  reportPrint = undefined;
  lastClaimAt = undefined;
  lastRuntimesNotice = 0;
  if (trailing !== undefined) clearTimeout(trailing);
  trailing = undefined;
}

/** The response header on GET .../runs/:runId/log that carries the log's line count (the cursor run-log frames continue from). */
export const RUN_LOG_TOTAL_HEADER = "x-controlrod-log-total";
