/**
 * Display-rate event coalescer with bounded queue and overflow-to-resync fallback.
 *
 * Batches high-frequency notifications into a single flush per animation frame when visible, or
 * a fixed timer interval when the tab is hidden (or when `requestAnimationFrame` is unavailable).
 * If more than `maxQueue` items accumulate before a flush runs, buffered deltas are dropped and
 * `onOverflow` is invoked so the caller can perform an authoritative resync.
 */

export const DEFAULT_MAX_QUEUE = 1000;
export const DEFAULT_HIDDEN_DELAY_MS = 50;

export interface EventCoalescerOptions<T> {
  /** Called once per display frame (or hidden fallback interval) with the coalesced batch. */
  onFlush: (items: T[]) => void;
  /** Called when buffered items exceed `maxQueue`; buffered items are dropped first. */
  onOverflow: () => void;
  /** Maximum buffered items before overflowing to resync. Defaults to 1000. */
  maxQueue?: number;
  /** Fallback delay in ms when hidden or rAF is unavailable. Defaults to 50. */
  hiddenDelayMs?: number;
  /** Visibility probe; defaults to `document.visibilityState === "hidden"`. */
  isHidden?: () => boolean;
}

export interface EventCoalescer<T> {
  /** Enqueues an item and schedules a display-rate flush if one is not already pending. */
  push: (item: T) => void;
  /** Synchronously flushes any buffered items and cancels pending timers. */
  flushNow: () => void;
  /** Cancels any pending rAF/timeout and drops buffered items; subsequent pushes are ignored. */
  dispose: () => void;
  /** Current number of buffered items waiting for the next flush. */
  pendingCount: () => number;
}

function defaultIsHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

export function createEventCoalescer<T>(options: EventCoalescerOptions<T>): EventCoalescer<T> {
  const maxQueue = options.maxQueue ?? DEFAULT_MAX_QUEUE;
  const hiddenDelayMs = options.hiddenDelayMs ?? DEFAULT_HIDDEN_DELAY_MS;
  const isHidden = options.isHidden ?? defaultIsHidden;

  let queue: T[] = [];
  let rafId: number | undefined;
  let timerId: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const cancelScheduled = () => {
    if (rafId !== undefined) {
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
      rafId = undefined;
    }
    if (timerId !== undefined) {
      clearTimeout(timerId);
      timerId = undefined;
    }
  };

  const runFlush = () => {
    cancelScheduled();
    if (disposed || queue.length === 0) return;
    const batch = queue;
    queue = [];
    options.onFlush(batch);
  };

  const schedule = () => {
    if (rafId !== undefined || timerId !== undefined) return;
    if (!isHidden() && typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(runFlush);
    } else {
      timerId = setTimeout(runFlush, hiddenDelayMs);
    }
  };

  return {
    push(item: T) {
      if (disposed) return;
      if (queue.length >= maxQueue) {
        cancelScheduled();
        queue = [];
        options.onOverflow();
        return;
      }
      queue.push(item);
      schedule();
    },
    flushNow() {
      runFlush();
    },
    dispose() {
      disposed = true;
      cancelScheduled();
      queue = [];
    },
    pendingCount() {
      return queue.length;
    },
  };
}
