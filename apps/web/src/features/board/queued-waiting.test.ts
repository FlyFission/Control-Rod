import { describe, expect, it } from "vitest";
import { queuedButWaiting } from "./useBoardData.js";

describe("a queued run that waits on something other than a free agent", () => {
  const author = { role: "author" } as const;
  const statusOf = new Map([["WP-ACC", "accepted"], ["WP-WIP", "in-work"], ["WP-CLOSED", "closed"]]);

  it("waits while any card it depends on is not accepted, as the server's claim does", () => {
    expect(queuedButWaiting({ status: "released", depends_on: [{ package_id: "WP-WIP" }] }, author, statusOf)).toBe(true);
    expect(queuedButWaiting({ status: "released", depends_on: [{ package_id: "WP-CLOSED" }] }, author, statusOf)).toBe(true);
    // A card the list does not hold is not known to be accepted.
    expect(queuedButWaiting({ status: "released", depends_on: [{ package_id: "WP-GONE" }] }, author, statusOf)).toBe(true);
    expect(queuedButWaiting({ status: "released", depends_on: [{ package_id: "WP-ACC" }] }, author, statusOf)).toBe(false);
    expect(queuedButWaiting({ status: "released" }, author, statusOf)).toBe(false);
  });

  it("checks dependencies only for an author on released work, as the claim does", () => {
    expect(queuedButWaiting({ status: "in-work", depends_on: [{ package_id: "WP-WIP" }] }, author, statusOf)).toBe(false);
    expect(queuedButWaiting({ status: "released", depends_on: [{ package_id: "WP-WIP" }] }, { role: "pre-check" }, statusOf)).toBe(false);
  });

  it("waits whenever the run records a hold", () => {
    expect(queuedButWaiting({ status: "in-verification" }, { role: "pre-check", waiting_reason: "Waiting for an independent runtime" }, statusOf)).toBe(true);
    expect(queuedButWaiting({ status: "released" }, { role: "author", waiting_cause: "usage-limit" }, statusOf)).toBe(true);
  });
});
