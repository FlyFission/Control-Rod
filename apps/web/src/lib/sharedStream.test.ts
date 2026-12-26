import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeChannel, type FakeLocks, installTabs, settleTabs } from "../test/tabs.js";
import { LEADER_QUIET_MS, LEADER_REPLY_MS, openSharedStream, type SharedStream } from "./sharedStream.js";

/** A stand-in event stream; every one a test opens is kept, so the test can count them. */
class FakeSource {
  static all: FakeSource[] = [];
  static get open(): FakeSource[] {
    return FakeSource.all.filter((s) => !s.closed);
  }
  closed = false;
  readyState = 0;
  readonly url: string;
  private listeners = new Map<string, ((m: MessageEvent<string>) => void)[]>();
  constructor(url: string) {
    this.url = url;
    FakeSource.all.push(this);
  }
  addEventListener(type: string, fn: (m: MessageEvent<string>) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  emit(type: string, data?: unknown, lastEventId = "") {
    if (type === "open") this.readyState = 1;
    for (const fn of this.listeners.get(type) ?? []) fn({ data: data === undefined ? undefined : JSON.stringify(data), lastEventId } as MessageEvent<string>);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
}

interface Tab {
  stream: SharedStream;
  /** Every frame this tab's consumers were given, in order. */
  got: { type: string; data: string | undefined; lastEventId: string }[];
  cursor: string | undefined;
}

/** Opens one tab the way lib/live.ts does: it remembers the last event id and resumes after it. */
function openTab(reopen = false): Tab {
  const tab: Tab = { got: [], cursor: undefined, stream: undefined as unknown as SharedStream };
  const take = (type: string) => (msg: MessageEvent<string>) => {
    if (msg.lastEventId) tab.cursor = msg.lastEventId;
    tab.got.push({ type, data: msg.data, lastEventId: msg.lastEventId });
  };
  tab.stream = openSharedStream({
    url: () => (tab.cursor ? `/events/stream?after=${tab.cursor}` : "/events/stream"),
    cursor: () => tab.cursor,
    reopen,
    handlers: { open: take("open"), checkpoint: take("checkpoint"), heartbeat: take("heartbeat"), error: take("error"), event: take("event"), "run-activity": take("run-activity") },
  });
  return tab;
}

async function openTabs(n: number): Promise<Tab[]> {
  const tabs: Tab[] = [];
  for (let i = 0; i < n; i++) {
    tabs.push(openTab());
    await settleTabs();
  }
  return tabs;
}

describe("shared event stream", () => {
  let locks: FakeLocks;
  let restore: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSource.all = [];
    vi.stubGlobal("EventSource", FakeSource);
    ({ locks, restore } = installTabs());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    restore();
    vi.useRealTimers();
  });

  it("opens exactly one stream for seven tabs, and all seven receive an event with the same name and payload", async () => {
    const tabs = await openTabs(7);
    expect(FakeSource.all).toHaveLength(1);
    const event = { seq: 9, type: "run.label", subject: "R-1234", data: { package: "WP-9" } };
    FakeSource.all[0]!.emit("event", event, "9");
    FakeSource.all[0]!.emit("run-activity", { runId: "R-1234", packageId: "WP-9", maxSeq: 3 }, "9");
    for (const tab of tabs) {
      expect(tab.got).toEqual([
        { type: "event", data: JSON.stringify(event), lastEventId: "9" },
        { type: "run-activity", data: JSON.stringify({ runId: "R-1234", packageId: "WP-9", maxSeq: 3 }), lastEventId: "9" },
      ]);
    }
    expect(FakeSource.all).toHaveLength(1);
  });

  it("hands the stream to exactly one follower when the leader closes, resuming after the last event seen", async () => {
    const tabs = await openTabs(7);
    FakeSource.all[0]!.emit("event", { seq: 41 }, "41");
    tabs[0]!.stream.close();
    await settleTabs();
    expect(FakeSource.all).toHaveLength(2);
    expect(FakeSource.all[0]!.closed).toBe(true);
    expect(FakeSource.open).toHaveLength(1);
    expect(FakeSource.open[0]!.url).toBe("/events/stream?after=41");
    FakeSource.open[0]!.emit("event", { seq: 42 }, "42");
    expect(tabs[0]!.got).toHaveLength(1);
    for (const tab of tabs.slice(1)) {
      expect(tab.got).toEqual([
        { type: "event", data: JSON.stringify({ seq: 41 }), lastEventId: "41" },
        { type: "event", data: JSON.stringify({ seq: 42 }), lastEventId: "42" },
      ]);
    }
  });

  it("takes over from a leader that holds the lock but no longer answers, leaving one stream", async () => {
    const tabs = await openTabs(7);
    FakeSource.all[0]!.emit("open");
    FakeSource.all[0]!.emit("event", { seq: 5 }, "5");
    // The leader's page hangs: it relays nothing more and does not answer.
    FakeChannel.all[0]!.deaf = true;
    vi.advanceTimersByTime(LEADER_QUIET_MS);
    await settleTabs();
    expect(FakeSource.all).toHaveLength(1);
    vi.advanceTimersByTime(LEADER_REPLY_MS);
    await settleTabs();
    // Every follower asked for the lock at once; the last keeps it and the others follow again.
    expect(FakeSource.open).toHaveLength(1);
    expect(FakeSource.open[0]).not.toBe(FakeSource.all[0]);
    expect(FakeSource.open[0]!.url).toBe("/events/stream?after=5");
    FakeSource.open[0]!.emit("event", { seq: 6 }, "6");
    for (const tab of tabs.slice(1)) expect(tab.got.at(-1)).toEqual({ type: "event", data: JSON.stringify({ seq: 6 }), lastEventId: "6" });
    // The old leader wakes up and follows. Quiet again: the new leader answers, so nobody takes the lock a second time.
    FakeChannel.all[0]!.deaf = false;
    const opened = FakeSource.all.length;
    vi.advanceTimersByTime(LEADER_QUIET_MS + LEADER_REPLY_MS);
    await settleTabs();
    expect(FakeSource.all).toHaveLength(opened);
    expect(FakeSource.open).toHaveLength(1);
  });

  it("keeps the leader while it answers, however quiet the stream is", async () => {
    await openTabs(3);
    vi.advanceTimersByTime(3 * (LEADER_QUIET_MS + LEADER_REPLY_MS));
    await settleTabs();
    expect(FakeSource.all).toHaveLength(1);
    expect(FakeSource.all[0]!.closed).toBe(false);
  });

  it("gives a tab that joins later a checkpoint at the leader's cursor when the stream is open", async () => {
    await openTabs(1);
    FakeSource.all[0]!.emit("open");
    FakeSource.all[0]!.emit("event", { seq: 7 }, "7");
    const late = openTab();
    await settleTabs();
    expect(late.got).toEqual([{ type: "checkpoint", data: undefined, lastEventId: "7" }]);
    expect(FakeSource.all).toHaveLength(1);
  });

  it("opens a stream per tab, as before, when the browser has no BroadcastChannel", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const tabs = await openTabs(2);
    expect(FakeSource.all).toHaveLength(2);
    expect(locks.isHeld).toBe(false);
    FakeSource.all[1]!.emit("event", { seq: 1 }, "1");
    expect(tabs[0]!.got).toHaveLength(0);
    expect(tabs[1]!.got).toEqual([{ type: "event", data: JSON.stringify({ seq: 1 }), lastEventId: "1" }]);
    tabs[1]!.stream.close();
    expect(FakeSource.all[1]!.closed).toBe(true);
  });

  it("opens a stream per tab, as before, when the browser has no Web Locks or refuses the lock", async () => {
    Object.defineProperty(navigator, "locks", { value: undefined, configurable: true });
    await openTabs(2);
    expect(FakeSource.all).toHaveLength(2);
    expect(FakeChannel.all).toHaveLength(0);

    Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
    locks.refuse = Object.assign(new Error("no storage access"), { name: "SecurityError" });
    await openTabs(2);
    expect(FakeSource.open).toHaveLength(4);
    expect(FakeChannel.all.every((c) => c.closed)).toBe(true);
  });

  it("releases its channel when a follower closes, and its stream and the lock when the leader closes", async () => {
    const [leader, follower] = await openTabs(2);
    follower!.stream.close();
    expect(FakeChannel.all[1]!.closed).toBe(true);
    expect(FakeSource.all).toHaveLength(1);
    expect(FakeSource.all[0]!.closed).toBe(false);
    expect(locks.isHeld).toBe(true);

    leader!.stream.close();
    await settleTabs();
    expect(FakeSource.all[0]!.closed).toBe(true);
    expect(FakeChannel.all[0]!.closed).toBe(true);
    expect(locks.isHeld).toBe(false);
    // Nothing is left waiting: no timer reopens a stream, and a new tab leads at once.
    vi.advanceTimersByTime(LEADER_QUIET_MS + LEADER_REPLY_MS);
    await settleTabs();
    expect(FakeSource.all).toHaveLength(1);
    await openTabs(1);
    expect(FakeSource.open).toHaveLength(1);
  });

  it("opens a fresh stream in the leader when a follower asks to reconnect", async () => {
    const tabs = await openTabs(2);
    FakeSource.all[0]!.emit("event", { seq: 3 }, "3");
    tabs[1]!.stream.close();
    openTab(true);
    await settleTabs();
    expect(FakeSource.all).toHaveLength(2);
    expect(FakeSource.all[0]!.closed).toBe(true);
    expect(FakeSource.open[0]!.url).toBe("/events/stream?after=3");
  });

  it("tells the followers when the leader drops a stalled stream, and a follower's drop does nothing", async () => {
    const tabs = await openTabs(2);
    tabs[1]!.stream.drop();
    expect(FakeSource.all[0]!.closed).toBe(false);
    expect(tabs[0]!.got).toHaveLength(0);
    tabs[0]!.stream.drop();
    expect(FakeSource.all[0]!.closed).toBe(true);
    expect(tabs[1]!.got).toEqual([{ type: "error", data: undefined, lastEventId: "" }]);
  });
});
