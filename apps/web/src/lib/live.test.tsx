import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, QueryObserver, useQuery } from "@tanstack/react-query";
import { RECONCILE_MS, STALL_MS, daemonSeenAt, liveFallback, markStreamLiveForDriver, startReconciliation, resetLiveStatus, scopedInvalidationKeys, untilNextReset, usageInterval, useLiveEvents, useLiveStatus } from "./live.js";
import { installTabs, settleTabs } from "../test/tabs.js";

/** A stand-in event stream the test can push messages through. */
class FakeSource {
  static last: FakeSource | undefined;
  closed = false;
  private listeners = new Map<string, ((m: MessageEvent<string>) => void)[]>();
  constructor(readonly url: string) {
    FakeSource.last = this;
  }
  addEventListener(type: string, fn: (m: MessageEvent<string>) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  emit(type: string, data: unknown, lastEventId = "") {
    for (const fn of this.listeners.get(type) ?? []) fn({ data: JSON.stringify(data), lastEventId } as MessageEvent<string>);
  }
  close() {
    this.closed = true;
  }
}

describe("live events", () => {
  it("scopes run.label invalidations to the affected run/package and falls back broadly on unknown events", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    try {
      const qc = new QueryClient();
      const spy = vi.spyOn(qc, "invalidateQueries");
      const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
      renderHook(() => useLiveEvents(true), { wrapper });
      FakeSource.last?.emit("event", { seq: 9, type: "run.label", subject: "R-1234", data: { package: "WP-9", label: "Run: python3" } });
      await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ["package", "WP-9"] }));
      expect(spy).toHaveBeenCalledWith({ queryKey: ["run-events", "WP-9", "R-1234"] });
      expect(spy).toHaveBeenCalledWith({ queryKey: ["run-transcript", "WP-9", "R-1234"] });
      expect(spy).toHaveBeenCalledWith({ queryKey: ["active-runs"] });
      for (const key of ["admin", "roster", "subscriptions", "records-head"]) {
        expect(spy).not.toHaveBeenCalledWith({ queryKey: [key] });
      }
      spy.mockClear();
      // Unmapped/unknown event types conservatively refresh everything including preparation and actions.
      FakeSource.last?.emit("event", { seq: 10, type: "future.unmapped", subject: "WP-9", data: {} });
      await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ["preparation", "WP-9"] }));
      for (const key of ["actions", "admin", "runtimes"]) expect(spy).toHaveBeenCalledWith({ queryKey: [key] });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refreshes everything only when the stream says history was lost", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    try {
      const qc = new QueryClient();
      const spy = vi.spyOn(qc, "invalidateQueries");
      const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
      renderHook(() => useLiveEvents(true), { wrapper });
      FakeSource.last?.emit("open", {});
      expect(spy).not.toHaveBeenCalledWith();
      FakeSource.last?.emit("loss", { resume_from: 10, reason: "too far behind to replay" });
      expect(spy).toHaveBeenCalledWith();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reads connecting until the stream opens, then live, then unknown after an error", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    try {
      resetLiveStatus();
      const qc = new QueryClient();
      const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
      const { result } = renderHook(() => { useLiveEvents(true); return useLiveStatus(); }, { wrapper });
      expect(result.current.status).toBe("connecting");
      act(() => FakeSource.last?.emit("open", {}));
      expect(result.current.status).toBe("live");
      act(() => FakeSource.last?.emit("error", {}));
      expect(result.current.status).toBe("unknown");
      expect(result.current.unknownSince).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("resumes after the last event it saw and refreshes what it shows on the first open after a drop", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    try {
      resetLiveStatus();
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
      let reads = 0;
      const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
      const { result } = renderHook(
        () => {
          useLiveEvents(true);
          useQuery({ queryKey: ["packages"], queryFn: () => ++reads });
          return useLiveStatus();
        },
        { wrapper },
      );
      await waitFor(() => expect(reads).toBe(1));
      const first = FakeSource.last!;
      expect(first.url).not.toContain("after=");
      act(() => first.emit("checkpoint", { head: 40 }, "40"));
      expect(result.current.status).toBe("live");
      act(() => first.emit("event", { seq: 41, type: "package.edited", subject: "WP-1" }, "41"));
      act(() => first.emit("error", {}));
      expect(result.current.status).toBe("unknown");
      act(() => result.current.reconnect());
      const second = FakeSource.last!;
      expect(second).not.toBe(first);
      expect(second.url).toContain("after=41");
      const before = reads;
      act(() => second.emit("open", {}));
      // The outage may have hidden a change no replay names, so everything on screen is read again,
      // and only then does the stream read live.
      await waitFor(() => expect(reads).toBeGreaterThan(before));
      await waitFor(() => expect(result.current.status).toBe("live"));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("stays live on heartbeats and reads unknown, closing the stream, after 45 seconds of silence", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("EventSource", FakeSource);
    try {
      resetLiveStatus();
      const qc = new QueryClient();
      const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
      const { result } = renderHook(() => { useLiveEvents(true); return useLiveStatus(); }, { wrapper });
      const source = FakeSource.last!;
      act(() => source.emit("open", {}));
      expect(result.current.status).toBe("live");
      for (let i = 0; i < 4; i++) {
        act(() => vi.advanceTimersByTime(15_000));
        act(() => source.emit("heartbeat", { at: "2026-11-06T10:00:00Z" }));
      }
      expect(result.current.status).toBe("live");
      expect(source.closed).toBe(false);
      act(() => vi.advanceTimersByTime(44_000));
      expect(result.current.status).toBe("live");
      act(() => vi.advanceTimersByTime(1_000));
      expect(result.current.status).toBe("unknown");
      expect(result.current.unknownSince).toBeTruthy();
      expect(source.closed).toBe(true);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("marks the stream live on its checkpoint frame", () => {
    vi.stubGlobal("EventSource", FakeSource);
    try {
      resetLiveStatus();
      const qc = new QueryClient();
      const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
      const { result } = renderHook(() => { useLiveEvents(true); return useLiveStatus(); }, { wrapper });
      act(() => FakeSource.last!.emit("checkpoint", { head: 3 }, "3"));
      expect(result.current.status).toBe("live");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("stays unknown after a reconnect until the refreshed reads of the work have arrived", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    try {
      resetLiveStatus();
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
      let release: (() => void) | undefined;
      let reads = 0;
      const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
      const { result } = renderHook(
        () => {
          useLiveEvents(true);
          useQuery({
            queryKey: ["packages"],
            queryFn: () => (++reads === 1 ? Promise.resolve(reads) : new Promise<number>((r) => (release = () => r(reads)))),
          });
          return useLiveStatus();
        },
        { wrapper },
      );
      await waitFor(() => expect(reads).toBe(1));
      act(() => FakeSource.last!.emit("open", {}));
      act(() => FakeSource.last!.emit("error", {}));
      act(() => result.current.reconnect());
      act(() => FakeSource.last!.emit("open", {}));
      await waitFor(() => expect(reads).toBe(2));
      // The refresh is still in flight: what is on screen is not yet current.
      expect(result.current.status).toBe("unknown");
      act(() => FakeSource.last!.emit("heartbeat", {}));
      expect(result.current.status).toBe("unknown");
      await act(async () => release!());
      await waitFor(() => expect(result.current.status).toBe("live"));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("stays unknown after a reconnect when the refreshed read of the work fails", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    try {
      resetLiveStatus();
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
      let reads = 0;
      const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
      const { result } = renderHook(
        () => {
          useLiveEvents(true);
          useQuery({ queryKey: ["office"], queryFn: () => (++reads === 1 ? Promise.resolve([]) : Promise.reject(new Error("down"))) });
          return useLiveStatus();
        },
        { wrapper },
      );
      await waitFor(() => expect(reads).toBe(1));
      act(() => FakeSource.last!.emit("open", {}));
      act(() => FakeSource.last!.emit("error", {}));
      act(() => result.current.reconnect());
      act(() => FakeSource.last!.emit("open", {}));
      await waitFor(() => expect(reads).toBe(2));
      await act(async () => {});
      await new Promise((r) => setTimeout(r, 50));
      expect(result.current.status).toBe("unknown");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("stays unknown when a second refresh during recovery replaces the first, until the replacement arrives", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    try {
      resetLiveStatus();
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
      const releases: (() => void)[] = [];
      let reads = 0;
      const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
      const { result } = renderHook(
        () => {
          useLiveEvents(true);
          useQuery({
            queryKey: ["packages"],
            queryFn: ({ signal }) =>
              ++reads === 1
                ? Promise.resolve(reads)
                : new Promise<number>((resolve, reject) => {
                    const n = reads;
                    releases.push(() => resolve(n));
                    signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
                  }),
          });
          return useLiveStatus();
        },
        { wrapper },
      );
      await waitFor(() => expect(reads).toBe(1));
      act(() => FakeSource.last!.emit("open", {}));
      act(() => FakeSource.last!.emit("error", {}));
      act(() => result.current.reconnect());
      act(() => FakeSource.last!.emit("open", {}));
      await waitFor(() => expect(reads).toBe(2));
      // A loss frame refreshes everything again, replacing the recovery's read.
      act(() => FakeSource.last!.emit("loss", { resume_from: 9 }, "9"));
      await waitFor(() => expect(reads).toBe(3));
      await act(async () => {});
      await new Promise((r) => setTimeout(r, 30));
      expect(result.current.status).toBe("unknown");
      await act(async () => releases[releases.length - 1]!());
      await waitFor(() => expect(result.current.status).toBe("live"));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("gives a tab that follows another tab's stream the same events, without opening a stream of its own", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    const tabs = installTabs();
    try {
      resetLiveStatus();
      const leaderQc = new QueryClient();
      const followerQc = new QueryClient();
      const spy = vi.spyOn(followerQc, "invalidateQueries");
      const wrapperFor = (qc: QueryClient) => ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
      renderHook(() => useLiveEvents(true), { wrapper: wrapperFor(leaderQc) });
      await act(async () => settleTabs());
      const source = FakeSource.last!;
      const { result } = renderHook(() => { useLiveEvents(true); return useLiveStatus(); }, { wrapper: wrapperFor(followerQc) });
      await act(async () => settleTabs());
      expect(FakeSource.last).toBe(source);
      act(() => source.emit("open", {}));
      expect(result.current.status).toBe("live");
      act(() => source.emit("event", { seq: 9, type: "run.label", subject: "R-1234", data: { package: "WP-9", label: "Run: python3" } }, "9"));
      await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ["package", "WP-9"] }));
      expect(spy).toHaveBeenCalledWith({ queryKey: ["run-events", "WP-9", "R-1234"] });
      expect(spy).toHaveBeenCalledWith({ queryKey: ["active-runs"] });
      expect(spy).not.toHaveBeenCalledWith();
      act(() => source.emit("loss", { resume_from: 10, reason: "too far behind to replay" }, "10"));
      expect(spy).toHaveBeenCalledWith();
    } finally {
      tabs.restore();
      vi.unstubAllGlobals();
    }
  });

  it("writes run-log and run-activity frames into the reads that hold that run, without reading", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    try {
      resetLiveStatus();
      const qc = new QueryClient();
      qc.setQueryData(["runlog", "WP-1", "R-1"], { lines: ["a"], total: 1 });
      qc.setQueryData(["run-events", "WP-1", "R-1", "running"], [{ seq: 1, event: { text: "one" } }]);
      qc.setQueryData(["card-run-events", "WP-1", "R-1", "running"], { events: [{ seq: 1, event: { text: "one" } }], failed: false });
      const spy = vi.spyOn(qc, "invalidateQueries");
      const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
      renderHook(() => useLiveEvents(true), { wrapper });
      act(() => FakeSource.last!.emit("open", {}));
      act(() => FakeSource.last!.emit("run-log", { runId: "R-1", packageId: "WP-1", from: 1, total: 3, stored: 3, lines: ["b", "c"] }));
      act(() => FakeSource.last!.emit("run-activity", { runId: "R-1", packageId: "WP-1", maxSeq: 2, events: [{ seq: 2, event: { text: "two" } }] }));
      await waitFor(() => expect(qc.getQueryData(["runlog", "WP-1", "R-1"])).toEqual({ lines: ["a", "b", "c"], total: 3 }));
      await waitFor(() => expect(qc.getQueryData<unknown[]>(["run-events", "WP-1", "R-1", "running"])).toHaveLength(2));
      expect(qc.getQueryData<{ events: unknown[] }>(["card-run-events", "WP-1", "R-1", "running"])!.events).toHaveLength(2);
      // No read was asked for: nothing about a log batch changes the card, the office or the run list.
      expect(spy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reads a run's log again when a frame was missed (a reconnect, a dropped frame), and only that read", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    try {
      resetLiveStatus();
      const qc = new QueryClient();
      qc.setQueryData(["runlog", "WP-1", "R-1"], { lines: ["a"], total: 1 });
      qc.setQueryData(["runlog", "WP-2", "R-2"], { lines: ["x"], total: 1 });
      const spy = vi.spyOn(qc, "invalidateQueries");
      const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
      renderHook(() => useLiveEvents(true), { wrapper });
      act(() => FakeSource.last!.emit("open", {}));
      // Lines 2 and 3 were sent while this tab was not connected; the next frame starts at 3.
      act(() => FakeSource.last!.emit("run-log", { runId: "R-1", packageId: "WP-1", from: 3, total: 4, stored: 4, lines: ["d"] }));
      await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ["runlog", "WP-1", "R-1"], exact: true }));
      expect(qc.getQueryData(["runlog", "WP-1", "R-1"])).toEqual({ lines: ["a"], total: 1 });
      spy.mockClear();
      // The heartbeat's cursors catch a run whose every frame was missed, and leave current reads alone.
      act(() => FakeSource.last!.emit("heartbeat", { at: "2026-12-13T00:00:00Z", daemon_seen_at: "2026-12-13T00:00:00Z", runs: [
        { runId: "R-2", packageId: "WP-2", log: 5, events: 0 },
        { runId: "R-9", packageId: "WP-9", log: 5, events: 0 },
      ] }));
      expect(spy).toHaveBeenCalledWith({ queryKey: ["runlog", "WP-2", "R-2"], exact: true });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(daemonSeenAt()).toBe("2026-12-13T00:00:00Z");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("puts a run's new lines in the open log of every tab, from the one stream the leader holds", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    const tabs = installTabs();
    try {
      resetLiveStatus();
      const leaderQc = new QueryClient();
      const followerQc = new QueryClient();
      for (const qc of [leaderQc, followerQc]) qc.setQueryData(["runlog", "WP-1", "R-1"], { lines: ["a"], total: 1 });
      const wrapperFor = (qc: QueryClient) => ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
      const leader = renderHook(() => useLiveEvents(true), { wrapper: wrapperFor(leaderQc) });
      await act(async () => settleTabs());
      const source = FakeSource.last!;
      const follower = renderHook(() => useLiveEvents(true), { wrapper: wrapperFor(followerQc) });
      await act(async () => settleTabs());
      expect(FakeSource.last).toBe(source);
      act(() => source.emit("open", {}));
      act(() => source.emit("run-log", { runId: "R-1", packageId: "WP-1", from: 1, total: 2, stored: 2, lines: ["b"] }));
      await act(async () => settleTabs());
      for (const qc of [leaderQc, followerQc]) await waitFor(() => expect(qc.getQueryData(["runlog", "WP-1", "R-1"])).toEqual({ lines: ["a", "b"], total: 2 }));
      leader.unmount();
      follower.unmount();
    } finally {
      tabs.restore();
      vi.unstubAllGlobals();
    }
  });

  it("polls a view only while the stream is not live", () => {
    vi.stubGlobal("EventSource", FakeSource);
    try {
      resetLiveStatus();
      expect(liveFallback(2000)).toBe(2000);
      const qc = new QueryClient();
      const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
      renderHook(() => useLiveEvents(true), { wrapper });
      act(() => FakeSource.last!.emit("open", {}));
      expect(liveFallback(2000)).toBe(false);
      act(() => FakeSource.last!.emit("error", {}));
      expect(liveFallback(2000)).toBe(2000);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refreshes one card's actions for a run that has not ended, and every card's when it ends", () => {
    const keys = (type: string, data: Record<string, unknown> = { package: "WP-1", role: "author" }) =>
      scopedInvalidationKeys({ seq: 1, type, subject: "R-1", data } as never).map((k) => JSON.stringify(k));
    expect(keys("run.label")).not.toContain(JSON.stringify(["actions"]));
    expect(keys("run.waiting")).toContain(JSON.stringify(["actions", "WP-1"]));
    expect(keys("run.waiting")).not.toContain(JSON.stringify(["actions"]));
    expect(keys("run.finished")).toContain(JSON.stringify(["actions"]));
    // An intake run belongs to a capture: while it runs, no card or card action changes.
    const intake = keys("run.started", { package: "C-1", role: "intake" });
    for (const k of ["inbox", "office", "packages", "actions"]) expect(intake).not.toContain(JSON.stringify([k]));
    expect(intake).toContain(JSON.stringify(["captures"]));
    // The Inbox lists a held intake run: holding it and letting it go refresh the Inbox and the summary.
    for (const type of ["run.waiting", "run.queued"]) {
      const held = keys(type, { package: "C-1", role: "intake" });
      expect(held).toContain(JSON.stringify(["inbox"]));
      expect(held).toContain(JSON.stringify(["control-room-summary"]));
      for (const k of ["office", "packages", "actions"]) expect(held).not.toContain(JSON.stringify([k]));
    }
    expect(keys("run.finished", { package: "C-1", role: "intake" })).toContain(JSON.stringify(["packages"]));
    const capture = scopedInvalidationKeys({ seq: 1, type: "capture.created", subject: "C-1" } as never).map((k) => JSON.stringify(k));
    expect(capture).toContain(JSON.stringify(["captures"]));
    expect(capture).not.toContain(JSON.stringify(["inbox"]));
  });
});

describe("a page that lost its stream", () => {
  const offline = async (body: (page: { status: () => string; opened: FakeSource[]; hide: (h: boolean) => void }) => Promise<void>) => {
    vi.useFakeTimers();
    const opened: FakeSource[] = [];
    vi.stubGlobal("EventSource", class extends FakeSource {
      constructor(url: string) {
        super(url);
        opened.push(this);
      }
    });
    let hidden = false;
    const seen = vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (hidden ? "hidden" : "visible"));
    resetLiveStatus();
    const qc = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    const { result, unmount } = renderHook(() => { useLiveEvents(true); return useLiveStatus(); }, { wrapper });
    const hide = (h: boolean) => {
      hidden = h;
      document.dispatchEvent(new Event("visibilitychange"));
    };
    try {
      await body({ status: () => result.current.status, opened, hide });
    } finally {
      unmount();
      seen.mockRestore();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  };
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  it("opens another by itself after 45 seconds of silence, from the last event it saw, and reads live again", () =>
    offline(async ({ status, opened }) => {
      act(() => opened[0]!.emit("event", { seq: 41, type: "package.edited", subject: "WP-1" }, "41"));
      await pass(STALL_MS);
      expect(status()).toBe("unknown");
      expect(opened).toHaveLength(1);
      await pass(1_000);
      expect(opened).toHaveLength(2);
      expect(opened[1]!.url).toContain("after=41");
      expect(status()).toBe("unknown");
      await act(async () => opened[1]!.emit("open", {}));
      await pass(0);
      expect(status()).toBe("live");
      await pass(STALL_MS - 1);
      expect(opened).toHaveLength(2);
    }));

  it("waits 1, 2, 5 and 10 seconds, then 30 between tries, and keeps one stream open at a time", () =>
    offline(async ({ opened }) => {
      act(() => opened[0]!.emit("error", {}));
      for (const [i, wait] of [1_000, 2_000, 5_000, 10_000, 30_000, 30_000].entries()) {
        await pass(wait - 1);
        expect(opened).toHaveLength(i + 1);
        await pass(1);
        expect(opened).toHaveLength(i + 2);
        act(() => opened.at(-1)!.emit("error", {}));
      }
      expect(opened.filter((s) => !s.closed)).toHaveLength(1);
    }));

  it("keeps the longer wait for a stream that opens and drops again, until a heartbeat shows it holds", () =>
    offline(async ({ opened }) => {
      act(() => opened[0]!.emit("error", {}));
      await pass(1_000);
      await act(async () => opened[1]!.emit("open", {}));
      act(() => opened[1]!.emit("error", {}));
      await pass(1_999);
      expect(opened).toHaveLength(2);
      await pass(1);
      expect(opened).toHaveLength(3);
      await act(async () => opened[2]!.emit("heartbeat", {}));
      act(() => opened[2]!.emit("error", {}));
      await pass(1_000);
      expect(opened).toHaveLength(4);
    }));

  it("tries at once when the network returns or the person comes back to the tab", () =>
    offline(async ({ opened, hide }) => {
      act(() => opened[0]!.emit("error", {}));
      act(() => void window.dispatchEvent(new Event("online")));
      expect(opened).toHaveLength(2);
      act(() => hide(true));
      expect(opened).toHaveLength(2);
      act(() => hide(false));
      expect(opened).toHaveLength(3);
      await act(async () => opened[2]!.emit("open", {}));
      act(() => hide(true));
      act(() => hide(false));
      act(() => void window.dispatchEvent(new Event("online")));
      expect(opened).toHaveLength(3);
    }));

  it("counts the silence a sleeping computer hid from its timers", () =>
    offline(async ({ status, opened, hide }) => {
      act(() => opened[0]!.emit("open", {}));
      act(() => hide(true));
      vi.setSystemTime(Date.now() + 3_600_000);
      act(() => hide(false));
      expect(status()).toBe("unknown");
      expect(opened[0]!.closed).toBe(true);
      expect(opened).toHaveLength(2);
    }));
});

describe("usage limits between frames", () => {
  it("reads usage limits again just after the soonest reset they name", () => {
    const now = Date.parse("2026-12-01T10:00:00Z");
    const data = { providers: [{ windows: [{ resets_at: "2026-12-01T12:00:00Z" }, { resets_at: "2026-12-01T09:00:00Z" }] }], used_up: [{ agent: "claude", until: "2026-12-01T10:30:00Z" }] };
    expect(untilNextReset(data, now)).toBe(30 * 60_000 + 1000);
    expect(untilNextReset({ providers: [] }, now)).toBe(false);
  });

  it("polls on the fallback timer while the stream is not live, and only at the next reset while it is", () => {
    resetLiveStatus();
    const interval = usageInterval(60_000);
    const later = new Date(Date.now() + 3_600_000).toISOString();
    const q = { state: { data: { paused_providers: [{ resets_at: later }] } } };
    expect(interval(q)).toBe(60_000);
    markStreamLiveForDriver();
    const ms = interval(q);
    expect(typeof ms).toBe("number");
    expect(ms as number).toBeGreaterThan(3_590_000);
    expect(interval({ state: { data: { providers: [] } } })).toBe(false);
    resetLiveStatus();
  });
});

describe("the slow reconciliation", () => {
  it("reads again only mounted data older than the reconciliation window", async () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    const observe = (queryKey: readonly unknown[]) => {
      qc.setQueryData(queryKey, []);
      const fn = vi.fn(async () => []);
      const unsubscribe = new QueryObserver(qc, { queryKey, queryFn: fn, staleTime: Infinity }).subscribe(() => undefined);
      return { fn, unsubscribe };
    };
    try {
      const stop = startReconciliation(qc);
      const old = observe(["office"]);
      vi.advanceTimersByTime(RECONCILE_MS / 2);
      const fresh = observe(["packages"]);
      qc.setQueryData(["unmounted"], 1);
      const unmounted = vi.fn(async () => 1);
      qc.getQueryCache().find({ queryKey: ["unmounted"] })!.setOptions({ queryKey: ["unmounted"], queryFn: unmounted });
      qc.getQueryCache().find({ queryKey: ["unmounted"] })!.setState({ dataUpdatedAt: 0 });
      vi.advanceTimersByTime(RECONCILE_MS / 2);
      await vi.waitFor(() => expect(old.fn).toHaveBeenCalledTimes(1));
      expect(fresh.fn).not.toHaveBeenCalled();
      expect(unmounted).not.toHaveBeenCalled();
      stop();
      fresh.unsubscribe();
      old.unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });
});
