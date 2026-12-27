import { createContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Run } from "../api/types.js";
import { allRunEvents } from "../features/case/StoryLine.js";
import { isVisible, useLiveStatus } from "../lib/live.js";

/**
 * What the agent panel and the card terminal's Run view share: following a run live (which run,
 * how often to ask, polling the recorded events) and keeping a scrolling transcript pinned to its
 * tail while the reader is at the bottom.
 */

/** Distance from bottom (px) within which live-tail auto-scroll stays pinned. */
export const BOTTOM_PIN_THRESHOLD_PX = 96;

/** No longer polled while the stream is live (kept for callers that name it); 2 s fallback when degraded or disabled. */
export const LIVE_SAFETY_POLL_MS = 15_000;
export const FALLBACK_POLL_MS = 2_000;

export function isNearBottom(el: HTMLElement, threshold = BOTTOM_PIN_THRESHOLD_PX): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= threshold;
}

export const isLive = (r: Pick<Run, "status">) => r.status === "running" || r.status === "queued";

const stamp = (r: Run) => Date.parse(r.finished_at ?? r.started_at ?? r.queued_at);

/**
 * The run to follow: the one asked for, else the newest live run, else the newest run.
 * Undefined when the package has no runs.
 */
export function pickRun(runs: readonly Run[], runId?: string): Run | undefined {
  if (runId !== undefined) {
    const asked = runs.find((r) => r.id === runId);
    if (asked) return asked;
  }
  const newest = [...runs].sort((a, b) => stamp(b) - stamp(a));
  return newest.find(isLive) ?? newest[0];
}

/**
 * How often to ask again while a run is live: never on its own while the event stream is up (its
 * frames carry the run's new events, and its heartbeat reports any that a view missed), quickly when
 * it is not.
 */
export function usePollMs(): number | false {
  return useLiveStatus().status === "live" ? false : FALLBACK_POLL_MS;
}

/**
 * Every recorded event of a run, asking only for what is new after the first read, and asking
 * again while the run is live and the tab is visible.
 */
export function useRunEvents(packageId: string, run: Run, enabled = true) {
  const qc = useQueryClient();
  const pollMs = usePollMs();
  const key = ["run-events", packageId, run.id, run.status] as const;
  return useQuery({
    queryKey: key,
    enabled,
    queryFn: async () => {
      const held = qc.getQueryData<Awaited<ReturnType<typeof allRunEvents>>>(key);
      const last = held?.at(-1)?.seq;
      if (held === undefined || last === undefined) return allRunEvents(packageId, run.id);
      const fresh = await allRunEvents(packageId, run.id, last);
      return fresh.length === 0 ? held : [...held, ...fresh];
    },
    refetchInterval: () => (isLive(run) && isVisible() ? pollMs : false),
  });
}

/** What a reader's own action inside the transcript can ask of the scroller. */
export interface TailControl {
  /** Remember where this element is, before a change that moves it. */
  anchor: (el: Element | null) => void;
  /** After the change, scroll so the remembered element is back where it was. */
  restore: () => void;
  /** Stop following the tail: the reader is looking at something. */
  pause: () => void;
}

export const TailContext = createContext<TailControl>({ anchor: () => undefined, restore: () => undefined, pause: () => undefined });

/** A scroll event this soon after a reader's gesture is the reader's (trackpad momentum keeps sending them). */
export const GESTURE_WINDOW_MS = 1000;

const SCROLL_KEYS = new Set(["PageUp", "PageDown", "ArrowUp", "ArrowDown", "Home", "End", " "]);
const UPWARD_KEYS = new Set(["PageUp", "ArrowUp", "Home"]);

/**
 * Follows the tail of a scrolling box while the reader wants that. Following is the reader's intent,
 * not "is the view near the bottom":
 * - only a reader's gesture (wheel, touch, a drag on the scrollbar, a scroll key on the box) ends it,
 *   and a scroll event counts as the reader's only within GESTURE_WINDOW_MS of one;
 * - the scrolls this hook writes are recognised and never end it;
 * - new content (`changed`) follows the tail; content growth alone never ends following and never
 *   drags a reader who left; scrolling back to the bottom by hand resumes it;
 * - a text selection inside the box holds the view still until it clears.
 * `jump` returns to the tail. Growth the reader causes (opening a long result, loading earlier
 * entries) goes through `control`, which keeps their place and, for an opened result, stops following.
 */
export function useTailFollow(changed: unknown) {
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const gestureAt = useRef(-Infinity);
  const dragging = useRef(false);
  const written = useRef<number | null>(null);
  const held = useRef<{ el: Element; top: number } | null>(null);
  const [following, setFollowing] = useState(true);
  const set = useCallback((on: boolean) => {
    follow.current = on;
    setFollowing(on);
  }, []);
  const write = useCallback((value: number) => {
    const el = box.current;
    if (!el) return;
    el.scrollTop = value;
    written.current = el.scrollTop;
  }, []);
  const selecting = useCallback(() => {
    const sel = typeof document === "undefined" ? null : document.getSelection();
    return !!sel && !sel.isCollapsed && sel.toString() !== "" && !!box.current && box.current.contains(sel.anchorNode);
  }, []);
  const toEnd = useCallback(() => {
    const el = box.current;
    if (el && follow.current && !selecting()) write(el.scrollHeight);
  }, [selecting, write]);
  useLayoutEffect(() => toEnd(), [changed, toEnd]);
  useEffect(() => {
    // The view catches up when the selection that held it clears.
    document.addEventListener("selectionchange", toEnd);
    return () => document.removeEventListener("selectionchange", toEnd);
  }, [toEnd]);
  useEffect(() => {
    const up = () => {
      if (dragging.current) gestureAt.current = Date.now();
      dragging.current = false;
    };
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
    return () => {
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
    };
  }, []);
  const handlers = {
    onScroll: (e: React.UIEvent<HTMLElement>) => {
      const el = e.currentTarget;
      // Our own write (the value was remembered): not the reader's.
      if (written.current !== null && Math.abs(el.scrollTop - written.current) < 1.5) return;
      written.current = null;
      if (!dragging.current && Date.now() - gestureAt.current > GESTURE_WINDOW_MS) return;
      set(isNearBottom(el));
    },
    onWheel: (e: React.WheelEvent<HTMLElement>) => {
      // Sideways, such as along a wide block, does not move the transcript up or down.
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      gestureAt.current = Date.now();
      if (e.deltaY < 0) set(false);
    },
    onTouchMove: () => {
      gestureAt.current = Date.now();
    },
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      // On the box itself (its scrollbar), not on something inside it.
      if (e.target === e.currentTarget) dragging.current = true;
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget || !SCROLL_KEYS.has(e.key)) return;
      gestureAt.current = Date.now();
      if (UPWARD_KEYS.has(e.key)) set(false);
    },
  };
  const jump = useCallback(() => {
    set(true);
    const el = box.current;
    if (el) write(el.scrollHeight);
  }, [set, write]);
  const control = useMemo<TailControl>(
    () => ({
      anchor: (el) => {
        held.current = el ? { el, top: el.getBoundingClientRect().top } : null;
      },
      restore: () => {
        const h = held.current;
        held.current = null;
        const el = box.current;
        if (!h || !el || !h.el.isConnected) return;
        const moved = h.el.getBoundingClientRect().top - h.top;
        if (moved !== 0) write(el.scrollTop + moved);
      },
      pause: () => set(false),
    }),
    [set, write],
  );
  return { box, following, handlers, jump, control };
}
