import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client.js";
import type { CrEvent } from "../api/types.js";
import { createEventCoalescer } from "./eventCoalescer.js";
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
] as const;

export interface RunActivityFrame {
  runId: string;
  packageId: string;
  maxSeq: number;
}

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
    for (const k of ["scrams", "scram", "scram-preview", "packages", "office", "office-figures", "inbox", "actions", "active-runs", "events", "records-head"]) {
      keys.push([k]);
    }
    return keys;
  }

  if (type.startsWith("run.")) {
    if (pkg) {
      keys.push(["package", pkg], ["preparation", pkg]);
      if (subject) {
        keys.push(["run", pkg, subject], ["run-events", pkg, subject], ["run-transcript", pkg, subject]);
      }
    } else if (subject) {
      keys.push(["package", subject]);
    }
    for (const k of ["packages", "office", "office-figures", "inbox", "active-runs", "actions", "events", "metrics", "usage", "records-head"]) {
      keys.push([k]);
    }
    return keys;
  }

  if (type.startsWith("package.") || type.startsWith("decision.") || type === "output.mismatch") {
    if (subject) keys.push(["package", subject], ["preparation", subject]);
    for (const k of ["packages", "office", "office-figures", "inbox", "actions", "events", "metrics", "active-runs", "records-head", "views"]) {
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
    for (const k of ["captures", "packages", "office", "office-figures", "inbox", "actions", "events", "records-head"]) {
      keys.push([k]);
    }
    return keys;
  }

  if (type.startsWith("budget.")) {
    for (const k of ["usage", "office", "office-figures", "inbox", "actions", "admin", "events", "records-head"]) {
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

/** A stream that sends nothing for this long is treated as dropped. The server sends a heartbeat about every 15 s. */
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
    const pendingKeys = new Map<string, readonly unknown[]>();
    let timer: ReturnType<typeof setTimeout> | undefined;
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

    const queueKey = (queryKey: readonly unknown[]) => {
      pendingKeys.set(JSON.stringify(queryKey), queryKey);
    };

    const flush = () => {
      timer = undefined;
      const batch = [...pendingKeys.values()];
      pendingKeys.clear();
      for (const queryKey of batch) {
        void qc.invalidateQueries({ queryKey });
      }
    };

    const activityCoalescer = createEventCoalescer<RunActivityFrame>({
      onFlush: (frames) => {
        const seen = new Map<string, { packageId: string; runId: string }>();
        for (const frame of frames) {
          seen.set(`${frame.packageId}\0${frame.runId}`, { packageId: frame.packageId, runId: frame.runId });
        }
        for (const { packageId, runId } of seen.values()) {
          void qc.invalidateQueries({ queryKey: ["run-transcript", packageId, runId] });
          void qc.invalidateQueries({ queryKey: ["run-events", packageId, runId] });
          void qc.invalidateQueries({ queryKey: ["package", packageId] });
        }
        void qc.invalidateQueries({ queryKey: ["active-runs"] });
        void qc.invalidateQueries({ queryKey: ["office"] });
        void qc.invalidateQueries({ queryKey: ["office-figures"] });
      },
      onOverflow: () => {
        void qc.invalidateQueries();
      },
    });

    const onMessage = (msg: MessageEvent<string>) => {
      alive(msg);
      try {
        const ev = JSON.parse(msg.data) as CrEvent;
        // The 1 s SCRAM budget starts here (dev builds log it; see lib/scramTiming.ts).
        if (isScramEvent(ev.type)) markScram("received");
        if (typeof ev.type === "string" && RUN_TERMINAL_EVENTS.has(ev.type)) {
          // Drain any pending run-activity batch before/alongside terminal invalidation so final state
          // is never overwritten by an older in-flight transcript fetch.
          activityCoalescer.flushNow();
        }
        for (const queryKey of scopedInvalidationKeys(ev)) queueKey(queryKey);
      } catch {
        // A message that is not an event still means something changed: fall back conservatively.
        for (const key of ALL_LIVE_QUERY_KEYS) queueKey([key]);
      }
      if (timer === undefined) timer = setTimeout(flush, 300);
    };

    const onRunActivity = (msg: MessageEvent<string>) => {
      // Ephemeral frame: keep stream alive without touching lastEventId.
      alive();
      try {
        const frame = JSON.parse(msg.data) as Partial<RunActivityFrame>;
        if (typeof frame.runId === "string" && typeof frame.packageId === "string" && typeof frame.maxSeq === "number") {
          activityCoalescer.push({ runId: frame.runId, packageId: frame.packageId, maxSeq: frame.maxSeq });
        }
      } catch {
        // Ignore malformed ephemeral frame; safety-net polling covers it.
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
      void qc.invalidateQueries();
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
    return () => {
      closed = true;
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      clearTimeout(redial);
      activityCoalescer.dispose();
      if (timer !== undefined) clearTimeout(timer);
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
