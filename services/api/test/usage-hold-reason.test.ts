import { describe, expect, it } from "vitest";
import { usageHoldReason } from "../src/usage-limits.js";

describe("what a run held for a used-up usage limit says", () => {
  const resets = "2026-12-10T13:43:00Z";

  it("tells a held check whose limit it waits for, until when, and the one step that moves it (#400)", () => {
    const said = usageHoldReason("codex", resets, true);
    expect(said).toBe("Codex's usage limit is used up, so this check waits until it resets, at 13:43 UTC on 2026-12-10. To have it checked sooner, open Setup and get another agent ready.");
    // Run.waiting_reason holds at most 300 characters (spec/work.tsp).
    expect(usageHoldReason("a-long-agent-name-nobody-registered", resets, true).length).toBeLessThanOrEqual(300);
  });

  it("keeps the words of a held author or intake run", () => {
    expect(usageHoldReason("codex", resets)).toBe("Codex's usage limit is used up. This card starts on its own when it resets, at 13:43 UTC on 2026-12-10.");
  });
});
