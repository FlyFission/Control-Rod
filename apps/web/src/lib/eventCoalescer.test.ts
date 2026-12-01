import { describe, expect, it, vi } from "vitest";
import type { CrEvent } from "../api/types.js";
import { createEventCoalescer } from "./eventCoalescer.js";
import { ALL_LIVE_QUERY_KEYS, scopedInvalidationKeys } from "./live.js";

describe("createEventCoalescer", () => {
  it("coalesces 10 rapid pushes into a single rAF flush when visible", () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    try {
      const flushes: number[][] = [];
      const onOverflow = vi.fn();
      const coalescer = createEventCoalescer<number>({
        onFlush: (items) => flushes.push(items),
        onOverflow,
        isHidden: () => false,
      });

      for (let i = 1; i <= 10; i++) coalescer.push(i);
      expect(flushes).toHaveLength(0);
      expect(rafCallbacks).toHaveLength(1);
      expect(coalescer.pendingCount()).toBe(10);

      rafCallbacks[0]!(16);
      expect(flushes).toEqual([[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]]);
      expect(coalescer.pendingCount()).toBe(0);
      expect(onOverflow).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("uses the 50 ms fallback timer when the document is hidden", () => {
    vi.useFakeTimers();
    try {
      const flushes: string[][] = [];
      const coalescer = createEventCoalescer<string>({
        onFlush: (items) => flushes.push(items),
        onOverflow: vi.fn(),
        isHidden: () => true,
      });

      coalescer.push("a");
      coalescer.push("b");
      vi.advanceTimersByTime(49);
      expect(flushes).toHaveLength(0);
      vi.advanceTimersByTime(1);
      expect(flushes).toEqual([["a", "b"]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("invokes onOverflow and resets the buffer when exceeding maxQueue", () => {
    vi.useFakeTimers();
    try {
      const onFlush = vi.fn();
      const onOverflow = vi.fn();
      const coalescer = createEventCoalescer<number>({
        onFlush,
        onOverflow,
        maxQueue: 5,
        isHidden: () => true,
      });

      for (let i = 0; i < 5; i++) coalescer.push(i);
      expect(onOverflow).not.toHaveBeenCalled();
      expect(coalescer.pendingCount()).toBe(5);

      // 6th push exceeds maxQueue -> drops buffer and triggers resync callback.
      coalescer.push(5);
      expect(onOverflow).toHaveBeenCalledTimes(1);
      expect(coalescer.pendingCount()).toBe(0);

      vi.advanceTimersByTime(100);
      expect(onFlush).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels pending rAF/timers on dispose and ignores subsequent pushes", () => {
    const cancelRaf = vi.fn();
    vi.stubGlobal("requestAnimationFrame", () => 42);
    vi.stubGlobal("cancelAnimationFrame", cancelRaf);
    try {
      const onFlush = vi.fn();
      const coalescer = createEventCoalescer<number>({
        onFlush,
        onOverflow: vi.fn(),
        isHidden: () => false,
      });

      coalescer.push(1);
      coalescer.dispose();
      expect(cancelRaf).toHaveBeenCalledWith(42);
      expect(coalescer.pendingCount()).toBe(0);

      coalescer.push(2);
      expect(coalescer.pendingCount()).toBe(0);
      expect(onFlush).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("flushes immediately on flushNow and cancels pending timer", () => {
    vi.useFakeTimers();
    try {
      const flushes: number[][] = [];
      const coalescer = createEventCoalescer<number>({
        onFlush: (items) => flushes.push(items),
        onOverflow: vi.fn(),
        isHidden: () => true,
      });

      coalescer.push(1);
      coalescer.push(2);
      coalescer.flushNow();
      expect(flushes).toEqual([[1, 2]]);
      expect(coalescer.pendingCount()).toBe(0);

      vi.advanceTimersByTime(100);
      expect(flushes).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("scopedInvalidationKeys", () => {
  const makeEvent = (type: string, subject: string, data?: Record<string, unknown>): CrEvent => ({
    seq: 1,
    at: "2026-11-30T00:00:00Z",
    type,
    subject,
    actor: { kind: "agent", id: "author-claude" },
    digest: { algorithm: "sha256", value: "0".repeat(64) },
    ...(data ? { data } : {}),
  });

  it("scopes run.label strictly to run, package, and office keys without invalidating admin/roster/subscriptions/records-head", () => {
    const keys = scopedInvalidationKeys(makeEvent("run.label", "R-123", { package: "WP-9", label: "Running tests" }));
    const topKeys = new Set(keys.map((k) => String(k[0])));
    expect(keys).toContainEqual(["package", "WP-9"]);
    expect(keys).toContainEqual(["run-events", "WP-9", "R-123"]);
    expect(keys).toContainEqual(["run-transcript", "WP-9", "R-123"]);
    expect(keys).toContainEqual(["active-runs"]);
    expect(keys).toContainEqual(["office"]);
    expect(keys).toContainEqual(["office-figures"]);
    for (const untouched of ["admin", "roster", "subscriptions", "views", "records-head", "scrams", "scram"]) {
      expect(topKeys.has(untouched)).toBe(false);
    }
  });

  it("invalidates scram and board keys on scram.* events", () => {
    const keys = scopedInvalidationKeys(makeEvent("scram.pulled", "S-1"));
    const topKeys = new Set(keys.map((k) => String(k[0])));
    for (const expected of ["scrams", "scram", "scram-preview", "packages", "office", "inbox", "actions", "active-runs"]) {
      expect(topKeys.has(expected)).toBe(true);
    }
  });

  it("falls back to all 21 query keys for unknown event types", () => {
    const keys = scopedInvalidationKeys(makeEvent("future.unknown-event", "WP-42"));
    const topKeys = new Set(keys.map((k) => String(k[0])));
    expect(keys).toContainEqual(["package", "WP-42"]);
    expect(keys).toContainEqual(["preparation", "WP-42"]);
    for (const k of ALL_LIVE_QUERY_KEYS) {
      expect(topKeys.has(k)).toBe(true);
    }
  });
});
