import { describe, expect, it } from "vitest";
import { causeKey, clip, noteSameCause } from "./same-cause.js";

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

  it("groups by how the failure starts, and never says a sentence after half a word", () => {
    const start = "Run failed: " + "the project's tests already fail on the base commit ".repeat(4);
    const out = noteSameCause([failed("A", clip(`${start} output of alpha ${"word ".repeat(100)}`, 500)), failed("B", clip(`${start} output of beta ${"word ".repeat(100)}`, 500))]);
    expect(out[0]!.detail).toMatch(/word… The same reason stopped 1 other card/);
  });

  it("clips at a whole word and says so", () => {
    expect(clip("Fix the base", 12)).toBe("Fix the base");
    expect(clip("Fix the base or this", 10)).toBe("Fix the…");
    expect(clip("Fix the base or this", 12)).toBe("Fix the base…");
    expect(clip("x".repeat(30), 10)).toBe("x".repeat(10) + "…");
  });
});
