import { afterEach, describe, expect, it, vi } from "vitest";
import { logWhyWaiting } from "../src/work.js";

/** A queued run that is not handed out says why in the server log, once per run and reason. */
describe("logWhyWaiting", () => {
  afterEach(() => vi.restoreAllMocks());

  it("writes one plain line per run and reason, and again when the reason changes", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const run = { id: "R-wait-1", role: "pre-check", package_id: "WP-1", round: 1 };
    expect(logWhyWaiting(run, "no agent was ready to check it")).toBe(true);
    expect(logWhyWaiting(run, "no agent was ready to check it")).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toBe("[control-rod] claim: queued pre-check run R-wait-1 for WP-1 round 1 is not being handed out: no agent was ready to check it");
    expect(logWhyWaiting(run, "its package is in-work, not in verification")).toBe(true);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("keeps each run's reason apart", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(logWhyWaiting({ id: "R-wait-2", role: "author" }, "same reason")).toBe(true);
    expect(logWhyWaiting({ id: "R-wait-3", role: "author" }, "same reason")).toBe(true);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
