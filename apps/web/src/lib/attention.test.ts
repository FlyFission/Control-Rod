import { afterEach, describe, expect, it, vi } from "vitest";
import { attentionItem as item } from "../test/fixtures.js";
import {
  attentionKey,
  createAttentionRetractionChannel,
  newArrivals,
  notificationText,
  readNotifyChoice,
  titleWithCount,
  writeNotifyChoice,
} from "./attention.js";

describe("tab title count", () => {
  it("puts a known count above zero in front of the title", () => {
    expect(titleWithCount("Control Rod", 3)).toBe("(3) Control Rod");
  });
  it("leaves the title alone when nothing waits or the count is not known", () => {
    expect(titleWithCount("Control Rod", 0)).toBe("Control Rod");
    expect(titleWithCount("Control Rod", undefined)).toBe("Control Rod");
  });
});

describe("new arrivals", () => {
  it("treats the same package on a new revision as a new item", () => {
    const before = new Set([attentionKey(item())]);
    expect(newArrivals(before, [item()])).toEqual([]);
    expect(newArrivals(before, [item({ package_revision: 2 })])).toHaveLength(1);
  });
  it("tells kinds apart on one package", () => {
    const before = new Set([attentionKey(item())]);
    expect(newArrivals(before, [item({ kind: "dispute" })])).toHaveLength(1);
  });
  it("treats a requeued run that fails or stops again on the same revision as a new dispute", () => {
    const first = item({ kind: "dispute", since: "2026-11-23T10:00:00Z" });
    const before = new Set([attentionKey(first)]);
    expect(newArrivals(before, [first])).toEqual([]);
    expect(newArrivals(before, [item({ kind: "dispute", since: "2026-11-23T11:00:00Z" })])).toHaveLength(1);
  });
  it("tells apart two captures held by the same SCRAM", () => {
    const one = item({ kind: "scram", scram_id: "S-1", capture_id: "C-1" });
    const before = new Set([attentionKey(one)]);
    expect(newArrivals(before, [item({ kind: "scram", scram_id: "S-1", capture_id: "C-2" })])).toHaveLength(1);
  });
  it("treats a run lost again on the same revision as a new item", () => {
    const lost = item({ kind: "lost", since: "2026-11-23T10:00:00Z" });
    const before = new Set([attentionKey(lost)]);
    expect(newArrivals(before, [lost])).toEqual([]);
    expect(newArrivals(before, [item({ kind: "lost", since: "2026-11-23T11:00:00Z" })])).toHaveLength(1);
  });
});

describe("notification text", () => {
  it("names one item by its kind only, with generic body text", () => {
    expect(notificationText([item()])).toEqual({ title: "Needs you: Accept", body: "Open Control Rod to see it." });
  });
  it("names a run that did not finish in plain words, never a dispute", () => {
    expect(notificationText([item({ kind: "unfinished" })])?.title).toBe("Needs you: Did not finish");
  });
  it("counts several without listing their titles", () => {
    const four = ["A", "B", "C", "D"].map((t, i) => item({ title: t, package_id: `WP-${i}` }));
    expect(notificationText(four)).toEqual({ title: "4 new items need you", body: "Open Control Rod to see them." });
  });
  it("names a check-that-disagreed item without the word 'dispute'", () => {
    expect(notificationText([item({ kind: "dispute" })])).toEqual({ title: "Needs you: Check that disagreed", body: "Open Control Rod to see it." });
  });
  it("never carries a record's title or a SCRAM reason", () => {
    const scram = item({ kind: "scram", title: "SCRAM: secret-project leaked a token", scram_id: "S-1" });
    const text = notificationText([scram]);
    expect(text?.title).toBe("Needs you: SCRAM");
    expect(JSON.stringify(text)).not.toContain("secret-project");
  });
  it("says nothing when nothing arrived", () => {
    expect(notificationText([])).toBeNull();
  });
});

describe("notify choice", () => {
  afterEach(() => window.localStorage.clear());
  it("is off until turned on, and belongs to one person", () => {
    expect(readNotifyChoice("ben")).toBe(false);
    writeNotifyChoice("ben", true);
    expect(readNotifyChoice("ben")).toBe(true);
    expect(readNotifyChoice("dora")).toBe(false);
    writeNotifyChoice("ben", false);
    expect(readNotifyChoice("ben")).toBe(false);
  });
});

describe("cross-tab attention retraction channel", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("broadcasts retraction keys to sibling tabs and stops delivering after close", () => {
    const channels = new Map<string, Set<FakeBroadcastChannel>>();

    class FakeBroadcastChannel {
      readonly name: string;
      private readonly listeners = new Set<(event: MessageEvent) => void>();

      constructor(name: string) {
        this.name = name;
        let peers = channels.get(name);
        if (!peers) {
          peers = new Set();
          channels.set(name, peers);
        }
        peers.add(this);
      }

      addEventListener(type: string, listener: (event: MessageEvent) => void) {
        if (type === "message") this.listeners.add(listener);
      }

      removeEventListener(type: string, listener: (event: MessageEvent) => void) {
        if (type === "message") this.listeners.delete(listener);
      }

      postMessage(data: unknown) {
        const peers = channels.get(this.name);
        if (!peers) return;
        for (const peer of peers) {
          if (peer === this) continue;
          for (const listener of peer.listeners) {
            listener({ data } as MessageEvent);
          }
        }
      }

      close() {
        channels.get(this.name)?.delete(this);
        this.listeners.clear();
      }
    }

    vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);

    const onRetractTabA = vi.fn();
    const onRetractTabB = vi.fn();
    const tabA = createAttentionRetractionChannel(onRetractTabA);
    const tabB = createAttentionRetractionChannel(onRetractTabB);

    tabA.retract("accept-WP-1---1");
    expect(onRetractTabB).toHaveBeenCalledWith("accept-WP-1---1");
    expect(onRetractTabA).not.toHaveBeenCalled();

    // Whitespace-only keys are ignored.
    tabA.retract("   ");
    expect(onRetractTabB).toHaveBeenCalledTimes(1);

    // After closing tabB, it no longer receives retractions.
    tabB.close();
    tabA.retract("dispute-WP-2---1");
    expect(onRetractTabB).toHaveBeenCalledTimes(1);

    // Closing tabA makes subsequent retract calls safe no-ops.
    tabA.close();
    expect(() => tabA.retract("accept-WP-3---1")).not.toThrow();
  });

  it("degrades to a safe no-op when BroadcastChannel is unavailable", () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const onRetract = vi.fn();
    const channel = createAttentionRetractionChannel(onRetract);

    expect(() => channel.retract("accept-WP-1---1")).not.toThrow();
    expect(() => channel.close()).not.toThrow();
    expect(onRetract).not.toHaveBeenCalled();
  });
});
