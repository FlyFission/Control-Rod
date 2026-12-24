import { describe, expect, it } from "vitest";
import { causeKey, noteSameCause } from "./same-cause.js";

const failed = (id: string, detail: string) => ({ kind: "unfinished", package_id: id, detail });

describe("same cause", () => {
  it("names how many other cards stopped for the same reason, ignoring ids and numbers", () => {
    const out = noteSameCause([
      failed("WP-1", "Run failed: checkout refused: /home/a/cards/WP-0001 overlaps a protected location"),
      failed("WP-2", "Run failed: checkout refused: /home/a/cards/WP-0002 overlaps a protected location"),
      failed("WP-3", "Run failed: checkout refused: /home/a/cards/WP-0003 overlaps a protected location"),
      failed("WP-4", "Run failed: tests timed out"),
    ]);
    expect(out[0]!.detail).toBe("Run failed: checkout refused: /home/a/cards/WP-0001 overlaps a protected location. The same reason stopped 2 other cards, so one fix clears them all.");
    expect(out[2]!.detail).toMatch(/2 other cards/);
    expect(out[3]!.detail).toBe("Run failed: tests timed out");
  });

  it("says both for a pair, and leaves stopped runs and other items alone", () => {
    const stopped = { kind: "unfinished", detail: "Author run stopped. Requeue it, or return or reject the package." };
    const out = noteSameCause([failed("A", "Run failed: x 1."), failed("B", "Run failed: x 2"), stopped, { ...stopped }, { kind: "accept", detail: "Run failed: x 3" }]);
    expect(out[0]!.detail).toBe("Run failed: x 1. The same reason stopped 1 other card, so one fix clears both.");
    expect(out[2]).toEqual(stopped);
    expect(out[4]!.detail).toBe("Run failed: x 3");
  });

  it("keys on the words, not digests", () => {
    expect(causeKey("Run failed: digest abcdef1234 at 12")).toBe(causeKey("Run failed: digest 99aa00ffee at 7"));
  });
});
