import { createContext, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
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

/** Slow safety-net poll when SSE is live; 2s fallback when degraded or disabled. */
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

/** How often to ask again while a run is live: slowly when the event stream is up, else quickly. */
export function usePollMs(): number {
  return useLiveStatus().status === "live" ? LIVE_SAFETY_POLL_MS : FALLBACK_POLL_MS;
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

/**
 * Keeps a scrolling box at its tail while the reader is near the bottom, and stops when they scroll
 * up. `jump` returns to the tail and follows again. `changed` is anything that means new content has
 * arrived; only that follows the tail. Growth the reader causes (opening a long result, loading
 * earlier entries) does not: it goes through `control`, which keeps the reader's place.
 */
export function useTailFollow(changed: unknown) {
  const box = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const held = useRef<{ el: Element; top: number } | null>(null);
  const [following, setFollowing] = useState(true);
  const toEnd = useCallback(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  useLayoutEffect(() => {
    if (pinned.current) toEnd();
  }, [changed, toEnd]);
  const onScroll = useCallback((el: HTMLElement) => {
    const near = isNearBottom(el);
    pinned.current = near;
    setFollowing(near);
  }, []);
  const jump = useCallback(() => {
    pinned.current = true;
    setFollowing(true);
    toEnd();
  }, [toEnd]);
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
        if (moved !== 0) el.scrollTop += moved;
      },
      pause: () => {
        pinned.current = false;
        setFollowing(false);
      },
    }),
    [],
  );
  return { box, following, onScroll, jump, control };
}
