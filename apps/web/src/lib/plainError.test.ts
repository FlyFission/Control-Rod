import { describe, expect, it } from "vitest";
import { FAILURE_KIND_WORDS, UNRECOGNISED, plainError, plainItem, plainStop } from "./plainError.js";

describe("plainError", () => {
  it("says the Codex sign-in folder limit in plain words, with the fix", () => {
    const p = plainError('Policy: the login directory could not be hashed, so the check cannot count: protected login entry "/Users/x/.codex/plugins/codex" is over the 20971520 byte limit');
    expect(p?.what).toMatch(/sign-in folder was too large/);
    expect(p?.fix).toMatch(/controlrod update/);
  });
  it("does not blame size when the sign-in folder simply could not be read", () => {
    const p = plainError("Policy: the login directory could not be hashed, so the check cannot count: open /x/.codex: permission denied");
    expect(p?.what).toMatch(/could not read the agent's sign-in folder/);
    expect(p?.fix).not.toMatch(/update/i);
  });
  it("names sign-in and usage limits", () => {
    expect(plainError("codex: not logged in")?.what).toBe("The agent is not signed in.");
    expect(plainError("HTTP 429 Too Many Requests")?.what).toBe("The agent hit its usage limit.");
  });
  it("keeps a short plain sentence as it is", () => {
    expect(plainError("Stopped by the owner before it started.")).toEqual({ what: "Stopped by the owner before it started." });
  });
  it("falls back to an honest general sentence for machine text, and says nothing without text", () => {
    expect(plainError("panic: runtime error: index out of range [3] with length 2")?.what).toBe("It stopped with an error Control Rod doesn't recognise yet. The agent's own words are under Details.");
    expect(plainError("   ")).toBeUndefined();
  });
});

describe("plainItem tags", () => {
  it("says what an item asks of the person, not the server's gate name", () => {
    expect(plainItem({ kind: "accept", risk: { label: "Standard gate" } }).label).toBe("Ready to accept");
    expect(plainItem({ kind: "release", risk: { label: "Quick gate" } }).label).toBe("Ready to release");
    expect(plainItem({ kind: "accept", risk: { label: "High consequence gate" } }).label).toBe("High risk: ready to accept");
    expect(plainItem({ kind: "scram", risk: { label: "Security hold" } }).label).toBe("Stopped for safety");
    expect(plainItem({ kind: "lost", risk: { label: "Outcome unknown" } }).label).toBe("Not sure the run stopped");
    expect(plainItem({ kind: "something-new", risk: { label: "Its own label" } }).label).toBe("Its own label");
    expect(plainItem({ kind: "dispute", detail: "Run failed: boom", risk: { label: "Check that disagreed" } }).label).toBe("Did not finish");
  });
});

describe("every stop says why", () => {
  it("has one plain sentence for each way a run can end", () => {
    const kinds = ["shutdown", "timeout", "lost", "out-of-contact", "stopped", "breaker", "unfinished-turn", "exited", "env-baseline", "service-outage", "usage-limit"] as const;
    for (const k of kinds) expect(FAILURE_KIND_WORDS[k]?.what).toMatch(/^[A-Z].*\.$/);
    expect(Object.keys(FAILURE_KIND_WORDS).sort()).toEqual([...kinds].sort());
  });

  it("prefers a recognised error, then the kind of stop, then says the cause is unknown", () => {
    expect(plainStop("HTTP 429 too many requests", "exited")?.what).toBe("The agent hit its usage limit.");
    expect(plainStop("panic: runtime error: index out of range", "timeout")?.what).toBe("It ran past its time limit and was stopped.");
    expect(plainStop(undefined, "exited")?.what).toBe("The agent's program quit before it finished.");
    expect(plainStop("panic: x/y", undefined)).toBe(UNRECOGNISED);
    expect(plainStop(undefined, undefined)).toBeUndefined();
  });

  it("shows the daemon's own reason when the base tests stop a card before its author", () => {
    const raw = "The project's tests already fail on the unchanged base commit 0123456789ab in this computer's sandbox (go test ./... exited with status 1), so the author was not started and no agent run was spent. Fix the base or this computer's setup, then run this card again (a rerun tests the base again).";
    const plain = plainStop(raw, "env-baseline");
    expect(plain?.what).toBe("The project's tests already fail on the unchanged base commit 0123456789ab in this computer's sandbox (go test ./... exited with status 1), so the author was not started and no agent run was spent.");
    expect(plain?.fix).toBe("Fix the base or this computer's setup, then run this card again (a rerun tests the base again).");
    const missing = plainError("The project's tests cannot run on the unchanged base commit 0123456789ab in this computer's sandbox, so the author was not started and no agent run was spent. Fix this computer's setup, then run this card again. go is not installed on this computer.");
    expect(missing?.what).toMatch(/^The project's tests cannot run on the unchanged base commit 0123456789ab/);
    expect(missing?.fix).toMatch(/go is not installed on this computer\.$/);
    expect(plainStop(undefined, "env-baseline")?.what).toMatch(/before any change/);
  });

  it("never tells the person 'Something went wrong' or 'Failed'", () => {
    const words = [UNRECOGNISED.what, ...Object.values(FAILURE_KIND_WORDS).map((p) => p.what)];
    for (const w of words) expect(w).not.toMatch(/something went wrong|\bfailed\b|oops/i);
  });
});

describe("same cause in the Inbox", () => {
  it("keeps the note that other cards stopped for the same reason beside the plain words", () => {
    const it2 = plainItem({ kind: "unfinished", detail: "Run failed: HTTP 429 too many requests. The same reason stopped 2 other cards, so one fix clears them all.", risk: { label: "x" } });
    expect(it2.detail).toBe("The agent hit its usage limit. Wait for the limit to reset, or pick another agent, then run it again. The same reason stopped 2 other cards, so one fix clears them all.");
    expect(it2.raw).toBe("HTTP 429 too many requests");
  });
});
