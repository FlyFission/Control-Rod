import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client.js";
import type { CrEvent } from "../api/types.js";
import { createEventCoalescer } from "./eventCoalescer.js";
import { type Patched, type RunActivityFrame, type RunLogData, type RunLogFrame, lastSeqOf, patchEventList, patchEventsRead, patchRunLog, patchTranscript } from "./livePatch.js";
import type { QueryClient } from "@tanstack/react-query";
import { isScramEvent, markScram } from "./scramTiming.js";
import { openSharedStream } from "./sharedStream.js";
export const LIVE_GAP_EVENT = "cr:live-gap";

/**
 * Full set of top-level TanStack Query keys invalidated on unknown/unmapped event types so new
 * backend events never silently go stale.
 */
export const ALL_LIVE_QUERY_KEYS = [
  "packages",
  "office",
  "inbox",
  "metrics",
  "events",
  "captures",
  "views",
  // What the viewer may do changes with decisions, qualifications and pins.
  "actions",
  "admin",
  "runtimes",
  "subscriptions",
  "roster",
  "usage",
  "active-runs",
  "run-events",
  "office-figures",
  "scrams",
  "scram",
  "person-verifications",
  "records-head",
  "scram-preview",
  "control-room-summary",
  "usage-limits",
  "card-run-events",
] as const;

export type { RunActivityFrame, RunLogFrame } from "./livePatch.js";

const RUN_TERMINAL_EVENTS = new Set([
  "run.finished",
  "run.failed",
  "run.stopped",
  "run.lost",
  "run.reconciled",
  "run.late-completion",
]);

/**
 * Maps a committed SSE event to the minimal set of TanStack Query keys it affects.
 * Unknown or unmapped event types fall back to the full key list so screens never silently go stale.
 */
export function scopedInvalidationKeys(ev: CrEvent): readonly (readonly unknown[])[] {
  const keys: (readonly unknown[])[] = [];
  const type = typeof ev.type === "string" ? ev.type : "";
  const subject = typeof ev.subject === "string" ? (ev.subject.split("/")[0] ?? ev.subject) : undefined;
  const pkg = typeof (ev.data as { package?: unknown } | undefined)?.package === "string"
    ? ((ev.data as { package: string }).package)
    : undefined;

  if (type === "run.label") {
    if (pkg) {
      keys.push(["package", pkg]);
      if (subject) {
        keys.push(["run-events", pkg, subject]);
        keys.push(["run-transcript", pkg, subject]);
      }
    } else if (subject) {
      keys.push(["package", subject]);
    }
    keys.push(["active-runs"], ["office"], ["office-figures"]);
    return keys;
  }

  if (type.startsWith("scram.")) {
    if (pkg) keys.push(["package", pkg]);
    for (const k of ["scrams", "scram", "scram-preview", "packages", "office", "office-figures", "inbox", "actions", "active-runs", "events", "records-head", "control-room-summary"]) {
      keys.push([k]);
    }
    return keys;
  }

  if (type.startsWith("run.")) {
    const ended = RUN_TERMINAL_EVENTS.has(type);
    const role = (ev.data as { role?: unknown } | undefined)?.role;
    if (pkg) {
      keys.push(["package", pkg], ["preparation", pkg]);
      if (subject) {
        keys.push(["run", pkg, subject], ["run-events", pkg, subject], ["run-transcript", pkg, subject], ["card-run-events", pkg, subject]);
      }
    } else if (subject) {
      keys.push(["package", subject]);
    }
    // An intake run belongs to a capture, not a card: while it runs it changes no card and no card's
    // actions (those read packages and their own runs). The Inbox does list a held intake run, so
    // holding it (run.waiting) or letting it go again (run.queued) refreshes the Inbox and the
    // control room's count of it. Its ending can draft cards, so an ending refreshes everything below.
    if (role === "intake" && !ended) {
      const inInbox = type === "run.waiting" || type === "run.queued";
      for (const k of ["captures", "office-figures", "active-runs", "events", "records-head", "control-room-summary", ...(inInbox ? ["inbox"] : [])]) keys.push([k]);
      return keys;
    }
    // What a person may do on a card reads that card and its own runs: a run that has not ended
    // changes only its own card's actions. An ending settles budgets, which every card's release reads.
    if (!ended && pkg) keys.push(["actions", pkg]);
    for (const k of ["packages", "office", "office-figures", "inbox", "active-runs", ...(ended || !pkg ? ["actions", "scrams"] : []), "events", "metrics", "usage", "records-head", "control-room-summary", "scram-preview"]) {
      keys.push([k]);
    }
    return keys;
  }

  if (type.startsWith("package.") || type.startsWith("decision.") || type === "output.mismatch") {
    if (subject) keys.push(["package", subject], ["preparation", subject]);
    for (const k of ["packages", "office", "office-figures", "inbox", "actions", "events", "metrics", "active-runs", "records-head", "views", "control-room-summary"]) {
      keys.push([k]);
    }
    return keys;
  }

  if (type.startsWith("preparation.")) {
    if (subject) keys.push(["package", subject], ["preparation", subject]);
    for (const k of ["packages", "office", "office-figures", "inbox", "actions", "events", "records-head"]) {
      keys.push([k]);
    }
    return keys;
  }

  if (type.startsWith("capture.")) {
    // A capture is not a card: the Inbox, the office list and every card's actions read packages only.
    for (const k of ["captures", "packages", "office-figures", "events", "records-head", "control-room-summary"]) {
      keys.push([k]);
    }
    return keys;
  }

  if (type.startsWith("budget.")) {
    for (const k of ["usage", "office", "office-figures", "inbox", "actions", "admin", "events", "records-head", "control-room-summary", "usage-limits"]) {
      keys.push([k]);
    }
    return keys;
  }

  if (type.startsWith("chain.")) {
    keys.push(["records-head"], ["events"]);
    return keys;
  }

  if (
    type.startsWith("member.") ||
    type.startsWith("signer-qualification.") ||
    type.startsWith("delegation.") ||
    type.startsWith("authenticator-credential.") ||
    type.startsWith("person-verification.")
  ) {
    for (const k of ["roster", "admin", "actions", "person-verifications", "events", "records-head"]) {
      keys.push([k]);
    }
    return keys;
  }

  if (
    type.startsWith("project.") ||
    type.startsWith("repo-binding.") ||
    type.startsWith("policy-set.") ||
    type.startsWith("sandbox-policy.") ||
    type.startsWith("machine.") ||
    type.startsWith("organization.") ||
    type.startsWith("setup.") ||
    type.startsWith("admin.") ||
    type.startsWith("runs.") ||
    type.startsWith("marking.")
  ) {
    for (const k of ["admin", "actions", "runtimes", "subscriptions", "packages", "office", "views", "events", "records-head"]) {
      keys.push([k]);
    }
    return keys;
  }

  // Conservative fallback for unknown/unmapped event types.
  if (subject) keys.push(["package", subject], ["preparation", subject]);
  if (pkg && pkg !== subject) keys.push(["package", pkg], ["preparation", pkg]);
  for (const k of ALL_LIVE_QUERY_KEYS) keys.push([k]);
  return keys;
}

/**
 * What the page knows about the event stream. "connecting" is before the first open: nothing is claimed
 * either way. "unknown" means the stream dropped and has not come
 * back, so nothing on screen can be called current; `unknownSince` is when it dropped. `generation`
 * changes when someone asks to reconnect, which opens a fresh stream. `droppedAt` (epoch ms) is when
 * the latest drop began and outlasts the recovery: a read whose data is older than it is last known,
 * even once the stream is live again (a read that was inactive at the drop is refreshed only later).
 */
export type LiveStatus = { status: "connecting" | "live" | "unknown"; unknownSince?: string; droppedAt?: number; generation: number };

let liveState: LiveStatus = { status: "connecting", generation: 0 };
const liveListeners = new Set<() => void>();

/**
 * The id of the last frame the stream gave (an event, the opening checkpoint or a loss frame), so a
 * reconnect resumes after it with ?after= instead of starting at the head and skipping the outage.
 */
let lastEventId: string | undefined;

/** The reads the board's work rests on; after a drop the stream reads live again only once these succeed. */
const REQUIRED_READS: readonly string[] = ["packages", "office"];

/** A stream that sends nothing for this long is treated as dropped. The server sends a heartbeat about every 10 s (STREAM_HEARTBEAT_MS). */
export const STALL_MS = 45_000;

/** How long a page without its stream waits before each new try; the last wait repeats until a stream answers. */
export const REDIAL_MS: readonly number[] = [1_000, 2_000, 5_000, 10_000, 30_000];

/** Back to the state before any stream has opened. Called by tests and by the identity transition (lib/session.ts), so signing out or in as someone else starts clean. */
export function resetLiveStatus() {
  lastEventId = undefined;
  setLive({ status: "connecting", generation: 0 });
}
function setLive(next: LiveStatus) {
  liveState = next;
  for (const fn of liveListeners) fn();
}
function markUnknown() {
  if (liveState.status === "unknown") return;
  const now = new Date();
  setLive({ ...liveState, status: "unknown", unknownSince: now.toISOString(), droppedAt: now.getTime() });
}
function markLive() {
  if (liveState.status === "live") return;
  setLive({ status: "live", generation: liveState.generation, ...(liveState.droppedAt !== undefined ? { droppedAt: liveState.droppedAt } : {}) });
}
/**
 * For a page driver without React (the live-load harness): the stream it opened is live, as
 * useLiveEvents marks it on a frame. The app itself never calls this.
 */
export function markStreamLiveForDriver(): void {
  markLive();
}
function subscribeLive(fn: () => void) {
  liveListeners.add(fn);
  return () => void liveListeners.delete(fn);
}
const readLive = () => liveState;

/** The stream state for screens that must not present stale state as current, and a way to reconnect. */
export function useLiveStatus(): { status: "connecting" | "live" | "unknown"; unknownSince?: string; droppedAt?: number; reconnect: () => void } {
  const st = useSyncExternalStore(subscribeLive, readLive, readLive);
  const reconnect = useCallback(() => setLive({ ...liveState, generation: liveState.generation + 1 }), []);
  return { status: st.status, ...(st.unknownSince ? { unknownSince: st.unknownSince } : {}), ...(st.droppedAt !== undefined ? { droppedAt: st.droppedAt } : {}), reconnect };
}

/**
 * Subscribes to the event stream and refreshes whatever the new event touches. Batches bursts
 * so a busy run does not redraw the screen on every log line. The tabs of one browser share one
 * stream (lib/sharedStream.ts): the frames arrive here the same way in the tab that holds it and
 * in the tabs it relays to.
 */
export function useLiveEvents(enabled: boolean): void {
  const qc = useQueryClient();
  const generation = useSyncExternalStore(subscribeLive, readLive, readLive).generation;
  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    let stall: ReturnType<typeof setTimeout> | undefined;
    let recovering = false;
    let closed = false;
    let epoch = 0;
    let down = false;
    let tries = 0;
    let redial: ReturnType<typeof setTimeout> | undefined;
    let lastFrameAt = Date.now();

    // Any frame means the stream is alive. A frame that ends a drop also refreshes everything on
    // screen: replay covers missed events, but a reconnect that could not resume (or a native retry
    // that started at the head) must not leave the outage's changes unseen.
    // A stream that never opens, or goes quiet, is closed and read as unknown, and another is opened
    // after each REDIAL_MS wait until one answers. The Reconnect control still opens one at once.
    const scheduleRedial = () => {
      down = true;
      if (redial !== undefined) return;
      redial = setTimeout(() => {
        redial = undefined;
        tries++;
        stream.redial();
        scheduleRedial();
      }, REDIAL_MS[Math.min(tries, REDIAL_MS.length - 1)]);
    };
    const redialNow = (ask: boolean) => {
      clearTimeout(redial);
      redial = undefined;
      tries = 0;
      stream.redial(ask);
      scheduleRedial();
    };
    const onStall = () => {
      clearTimeout(stall);
      stall = undefined;
      epoch++;
      markUnknown();
      window.dispatchEvent(new Event(LIVE_GAP_EVENT));
      stream.drop();
      scheduleRedial();
    };
    const armStall = () => {
      if (stall !== undefined) clearTimeout(stall);
      stall = setTimeout(onStall, STALL_MS);
    };
    armStall();
    // After a drop the stream stays unknown until everything on screen has been read again and the
    // reads the work rests on (REQUIRED_READS) succeeded. A failed refresh leaves it unknown, with the
    // Reconnect control still offered; a drop during the refresh starts over.
    // Another invalidation during recovery (a loss frame, or the event flush) can replace a refetch,
    // so recovery does not trust the first promise alone: it waits until every required read is
    // idle, and counts as recovered only reads that succeeded with data newer than the recovery.
    const required = () =>
      qc.getQueryCache().findAll({ type: "active" }).filter((q) => REQUIRED_READS.includes(String(q.queryKey[0])));
    const settled = () =>
      new Promise<void>((resolve) => {
        const check = () => {
          if (closed || required().every((q) => q.state.fetchStatus === "idle")) {
            unsubscribe();
            resolve();
          }
        };
        const unsubscribe = qc.getQueryCache().subscribe(check);
        check();
      });
    const recover = async () => {
      recovering = true;
      const mine = epoch;
      const started = Date.now();
      try {
        await qc.invalidateQueries();
        await settled();
      } finally {
        recovering = false;
      }
      if (closed || mine !== epoch) return;
      const recovered = required().every((q) => q.state.status === "success" && q.state.dataUpdatedAt >= started);
      if (recovered) markLive();
    };
    const alive = (msg?: { lastEventId?: string }) => {
      if (msg?.lastEventId) lastEventId = msg.lastEventId;
      down = false;
      lastFrameAt = Date.now();
      clearTimeout(redial);
      redial = undefined;
      armStall();
      if (liveState.status !== "unknown") return markLive();
      if (!recovering) void recover();
    };

    const frames = createLiveFrames(qc);

    const onMessage = (msg: MessageEvent<string>) => {
      alive(msg);
      let ev: CrEvent | undefined;
      try {
        ev = JSON.parse(msg.data) as CrEvent;
      } catch {
        ev = undefined;
      }
      // The 1 s SCRAM budget starts here (dev builds log it; see lib/scramTiming.ts).
      if (ev && isScramEvent(ev.type)) markScram("received");
      frames.event(ev);
    };

    // Ephemeral frames keep the stream alive without touching lastEventId: they carry their own cursors.
    const ephemeral = (handle: (data: unknown) => void) => (msg: MessageEvent<string>) => {
      alive();
      let data: unknown;
      try {
        data = msg.data ? JSON.parse(msg.data) : undefined;
      } catch {
        return;
      }
      handle(data);
    };
    const onRunActivity = ephemeral((d) => frames.runActivity(d));
    const onRunLog = ephemeral((d) => frames.runLog(d));
    const onRuntimes = ephemeral(() => frames.runtimes());
    const onHeartbeat = (msg: MessageEvent<string>) => {
      alive(msg);
      try {
        if (msg.data) frames.heartbeat(JSON.parse(msg.data));
      } catch {
        // A heartbeat that cannot be read still says the stream is alive.
      }
    };

    // The browser's own retry sends the last event id, and a Reconnect opens a new stream with
    // ?after= the last id seen; either way the stream replays what was missed. The stream opens with
    // a checkpoint frame carrying the head id, so a reconnect before any event still resumes from a
    // known place. A loss frame (replay impossible) refreshes everything, as does the first frame
    // after a drop.
    const onLoss = (msg: MessageEvent<string>) => {
      alive(msg);
      window.dispatchEvent(new Event(LIVE_GAP_EVENT));
      frames.loss();
    };
    const onError = () => {
      epoch++;
      if (stall !== undefined) clearTimeout(stall);
      stall = undefined;
      markUnknown();
      window.dispatchEvent(new Event(LIVE_GAP_EVENT));
      scheduleRedial();
    };
    // Only a heartbeat, seconds into a stream, shows that it holds; a stream that opens and drops
    // again keeps its longer wait.
    const onHeartbeat = (msg: MessageEvent<string>) => {
      tries = 0;
      alive(msg);
    };
    const onFrame = (msg: MessageEvent<string>) => alive(msg);
    const stream = openSharedStream({
      url: () => api.streamUrl(lastEventId),
      cursor: () => lastEventId,
      // Unknown at this point means Reconnect ran this effect again: ask for a fresh stream.
      reopen: liveState.status === "unknown",
      handlers: {
        open: () => alive(),
        checkpoint: onFrame,
        heartbeat: onHeartbeat,
        loss: onLoss,
        error: onError,
        message: onMessage,
        event: onMessage,
        "run-activity": onRunActivity,
        "run-log": onRunLog,
        runtimes: onRuntimes,
      },
    });
    // The network coming back, or someone returning to the tab, is worth a try at once. Every tab hears
    // "online", so only the one that holds the stream acts on it. Timers rest while a computer sleeps,
    // so a tab that comes back also counts the silence it slept through.
    const onOnline = () => {
      if (down) redialNow(false);
    };
    const onVisible = () => {
      if (!isVisible()) return;
      if (!down && Date.now() - lastFrameAt >= STALL_MS) onStall();
      if (down) redialNow(true);
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    const reconciling = startReconciliation(qc);
    return () => {
      closed = true;
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      clearTimeout(redial);
      frames.dispose();
      reconciling();
      if (stall !== undefined) clearTimeout(stall);
      stream.close();
    };
  }, [enabled, qc, generation]);
}

/** True while the tab is visible, so animations and polling can rest when it is not. */
export function isVisible(): boolean {
  return (
    typeof document === "undefined" || document.visibilityState !== "hidden"
  );
}

/* ---------- what the stream's frames do to the page's reads ---------- */

/** How long chain events wait to be batched into one round of invalidations. */
export const EVENT_BATCH_MS = 300;

/**
 * The slow safety reconciliation: every this often, any read on screen that nothing has refreshed
 * for that long is read again, so a change that sends no frame (or a frame the invalidation map does
 * not cover) can never leave a screen stale for longer. Everything that changes in normal use sends
 * a frame; this is the floor under it, not how the page stays current.
 */
export const RECONCILE_MS = 10 * 60_000;

/** How often a view asks again on its own when the stream is not live (dropped, or not yet open). */
export const FALLBACK_POLL_MS = 2_000;

/**
 * A view's own refetch interval: none while the stream is live (frames keep it current, and the
 * reconciliation covers the rest), `ms` while it is not, so a page without its stream still moves.
 * Read at each schedule, so a drop (which refreshes every view) switches every view to polling.
 */
export function liveFallback(ms: number): number | false {
  return liveState.status === "live" ? false : ms;
}

/**
 * Usage limits change on their own when a window resets (and a pause set to end at the reset ends
 * then): while the stream is live they are read again just after the soonest reset or used-up time
 * they name, instead of on a timer. False when they name none ahead.
 */
export function untilNextReset(data: unknown, now = Date.now()): number | false {
  let soonest = Infinity;
  const visit = (v: unknown, depth: number) => {
    if (depth > 6 || v === null || typeof v !== "object") return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if ((k === "resets_at" || k === "until") && typeof x === "string") {
        const t = Date.parse(x);
        if (t > now && t < soonest) soonest = t;
      } else visit(x, depth + 1);
    }
  };
  visit(data, 0);
  // A second past the reset, so the reading after it is the one taken; never sooner than that.
  return soonest === Infinity ? false : Math.max(1000, soonest - now + 1000);
}

/**
 * The refetch interval for usage limits and what is built on them: while the stream is live, only at
 * the next reset they name (a runtimes frame brings every new reading, pause and unpause); else `ms`.
 */
export function usageInterval(ms: number): (q: { state: { data: unknown } }) => number | false {
  return (q) => (liveState.status === "live" ? untilNextReset(q.state.data) : ms);
}

/** Refreshes reads on screen that nothing refreshed for RECONCILE_MS. Returns the stop function. */
export function startReconciliation(qc: QueryClient, every = RECONCILE_MS): () => void {
  const t = setInterval(() => {
    const now = Date.now();
    void qc.invalidateQueries({
      predicate: (q) => q.getObserversCount() > 0 && now - q.state.dataUpdatedAt >= every,
    });
  }, every);
  return () => clearInterval(t);
}

/** When the daemon last claimed, as the stream's heartbeat reports it (GET /runtimes reported_at between reads). */
let daemonSeen: string | undefined;
const daemonSeenListeners = new Set<() => void>();
export function daemonSeenAt(): string | undefined {
  return daemonSeen;
}
export function subscribeDaemonSeen(fn: () => void): () => void {
  daemonSeenListeners.add(fn);
  return () => void daemonSeenListeners.delete(fn);
}
function setDaemonSeen(at: string | undefined) {
  if (!at || (daemonSeen !== undefined && Date.parse(at) <= Date.parse(daemonSeen))) return;
  daemonSeen = at;
  for (const fn of daemonSeenListeners) fn();
}

export interface LiveFrames {
  /** A chain event (undefined when the frame could not be read: everything is refreshed). */
  event: (ev: CrEvent | undefined) => void;
  runActivity: (frame: unknown) => void;
  runLog: (frame: unknown) => void;
  runtimes: () => void;
  heartbeat: (beat: unknown) => void;
  loss: () => void;
  dispose: () => void;
}

type HeartbeatRun = { runId: string; packageId: string; log: number; events: number };

/**
 * What each stream frame does to the page's reads. Used by useLiveEvents, and by the live-load
 * harness (services/api/test/live-load) so it measures this very code.
 * - chain events: the invalidation map, batched for EVENT_BATCH_MS;
 * - run-activity and run-log: the carried events and lines are written into every held read of that
 *   run (patch), once per display frame; a read that does not end where the frame begins is read again;
 * - runtimes: the daemon's report changed, so its reads are refreshed;
 * - heartbeat: the cursors of live runs are compared with what is held, and only reads that fell
 *   behind are read again; the daemon's last claim time feeds the daemon notice.
 */
export function createLiveFrames(qc: QueryClient): LiveFrames {
  const pendingKeys = new Map<string, readonly unknown[]>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    timer = undefined;
    const batch = [...pendingKeys.values()];
    pendingKeys.clear();
    for (const queryKey of batch) void qc.invalidateQueries({ queryKey });
  };
  const queue = (keys: readonly (readonly unknown[])[]) => {
    for (const k of keys) pendingKeys.set(JSON.stringify(k), k);
    if (timer === undefined) timer = setTimeout(flush, EVENT_BATCH_MS);
  };

  /** Writes `patch` into every held read under `prefix`; a gap refreshes just that read. */
  const apply = <T>(prefix: readonly unknown[], patch: (held: T | undefined) => Patched<T>) => {
    for (const q of qc.getQueryCache().findAll({ queryKey: prefix })) {
      if (q.state.status !== "success") continue;
      const next = patch(q.state.data as T | undefined);
      if (next === undefined) continue;
      if (next === "gap") void qc.invalidateQueries({ queryKey: q.queryKey, exact: true });
      else qc.setQueryData(q.queryKey, next);
    }
  };

  type Frame = { kind: "activity"; f: RunActivityFrame } | { kind: "log"; f: RunLogFrame };
  const coalescer = createEventCoalescer<Frame>({
    onFlush: (frames) => {
      for (const fr of frames) {
        const { packageId, runId } = fr.f;
        if (fr.kind === "log") {
          apply<RunLogData>(["runlog", packageId, runId], (held) => patchRunLog(held, fr.f as RunLogFrame));
        } else {
          const f = fr.f as RunActivityFrame;
          apply<{ seq: number; event: unknown }[]>(["run-events", packageId, runId], (held) => patchEventList(held, f));
          apply<{ events: { seq: number; event: unknown }[] }>(["run-transcript", packageId, runId], (held) => patchTranscript(held, f));
          apply<{ events: { seq: number; event: unknown }[]; failed: boolean }>(["card-run-events", packageId, runId], (held) => patchEventsRead(held, f));
        }
      }
    },
    onOverflow: () => void qc.invalidateQueries(),
  });

  const isRun = (f: unknown): f is { runId: string; packageId: string } =>
    typeof (f as { runId?: unknown })?.runId === "string" && typeof (f as { packageId?: unknown })?.packageId === "string";

  return {
    event: (ev) => {
      if (!ev) return queue(ALL_LIVE_QUERY_KEYS.map((k) => [k]));
      // Drain any pending frame patches first, so a run's final state is never overwritten by an older one.
      if (typeof ev.type === "string" && RUN_TERMINAL_EVENTS.has(ev.type)) coalescer.flushNow();
      queue(scopedInvalidationKeys(ev));
    },
    runActivity: (f) => {
      if (isRun(f) && typeof (f as RunActivityFrame).maxSeq === "number") coalescer.push({ kind: "activity", f: f as RunActivityFrame });
    },
    runLog: (f) => {
      if (isRun(f) && typeof (f as RunLogFrame).from === "number" && typeof (f as RunLogFrame).total === "number") coalescer.push({ kind: "log", f: f as RunLogFrame });
    },
    runtimes: () => queue([["runtimes"], ["usage-limits"], ["subscriptions"], ["control-room-summary"]]),
    heartbeat: (beat) => {
      const b = beat as { daemon_seen_at?: unknown; runs?: unknown } | undefined;
      if (typeof b?.daemon_seen_at === "string") setDaemonSeen(b.daemon_seen_at);
      if (!Array.isArray(b?.runs)) return;
      // Frames sent before this beat are applied first, so a cursor they already carry is not read again.
      coalescer.flushNow();
      for (const r of b.runs as HeartbeatRun[]) {
        if (!isRun(r)) continue;
        for (const q of qc.getQueryCache().findAll({ queryKey: ["runlog", r.packageId, r.runId] })) {
          const total = (q.state.data as RunLogData | undefined)?.total;
          if (q.state.status === "success" && (typeof total !== "number" || total < r.log)) void qc.invalidateQueries({ queryKey: q.queryKey, exact: true });
        }
        for (const prefix of ["run-events", "run-transcript", "card-run-events"]) {
          for (const q of qc.getQueryCache().findAll({ queryKey: [prefix, r.packageId, r.runId] })) {
            if (q.state.status !== "success") continue;
            const last = lastSeqOf(q.state.data) ?? 0;
            if (last < r.events) void qc.invalidateQueries({ queryKey: q.queryKey, exact: true });
          }
        }
      }
    },
    loss: () => void qc.invalidateQueries(),
    dispose: () => {
      coalescer.dispose();
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}
