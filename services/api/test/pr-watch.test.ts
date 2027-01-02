import { describe, expect, it } from "vitest";
import { PullRequestWatcher, WATCH_FRESH_MS, WATCH_RETRY_MS, WATCH_STALE_MS, watchFromFacts } from "../src/pr-watch.js";

/** Pull request state on the card (change record pr-watch): gh's facts mapped to fixed words. */
const at = new Date("2026-11-28T02:00:00Z");
const facts = (state: string, rollup: unknown[] = []) => JSON.stringify({ state, statusCheckRollup: rollup });
const run = (status: string, conclusion = "") => ({ __typename: "CheckRun", status, conclusion });
const ctx = (state: string) => ({ __typename: "StatusContext", state });

describe("watchFromFacts", () => {
  it("maps each pull request state and check rollup to its word", () => {
    expect(watchFromFacts(facts("OPEN", [run("COMPLETED", "SUCCESS"), ctx("SUCCESS"), run("COMPLETED", "SKIPPED")]), at)).toEqual({ state: "open", checks: "passing", read_at: at.toISOString() });
    expect(watchFromFacts(facts("OPEN", [run("COMPLETED", "SUCCESS"), run("IN_PROGRESS")]), at)?.checks).toBe("pending");
    expect(watchFromFacts(facts("OPEN", [ctx("PENDING")]), at)?.checks).toBe("pending");
    expect(watchFromFacts(facts("OPEN", [run("IN_PROGRESS"), run("COMPLETED", "TIMED_OUT")]), at)?.checks).toBe("failing");
    expect(watchFromFacts(facts("OPEN", [ctx("ERROR")]), at)?.checks).toBe("failing");
    expect(watchFromFacts(facts("OPEN"), at)?.checks).toBe("none");
    expect(watchFromFacts(facts("MERGED"), at)?.state).toBe("merged");
    expect(watchFromFacts(facts("CLOSED"), at)?.state).toBe("closed");
  });

  it("says when the branch conflicts with its base, and only then", () => {
    expect(watchFromFacts(JSON.stringify({ state: "OPEN", statusCheckRollup: [], mergeable: "CONFLICTING" }), at))
      .toEqual({ state: "open", checks: "none", conflicts: true, read_at: at.toISOString() });
    expect(watchFromFacts(JSON.stringify({ state: "OPEN", statusCheckRollup: [], mergeable: "MERGEABLE" }), at)?.conflicts).toBeUndefined();
    expect(watchFromFacts(JSON.stringify({ state: "OPEN", statusCheckRollup: [], mergeable: null }), at)?.conflicts).toBeUndefined();
    expect(watchFromFacts(JSON.stringify({ state: "MERGED", statusCheckRollup: [], mergeable: "CONFLICTING" }), at)?.conflicts).toBeUndefined();
  });

  it("says a reviewer asked for changes only while open, from GitHub's fixed word", () => {
    const f = (state: string, reviewDecision: unknown) => watchFromFacts(JSON.stringify({ state, statusCheckRollup: [], reviewDecision }), at);
    expect(f("OPEN", "CHANGES_REQUESTED")?.changes_requested).toBe(true);
    for (const d of ["APPROVED", "REVIEW_REQUIRED", null, "changes_requested", { x: 1 }]) expect(f("OPEN", d)?.changes_requested).toBeUndefined();
    expect(f("MERGED", "CHANGES_REQUESTED")?.changes_requested).toBeUndefined();
  });

  it("names the failing checks, cleaned and capped, and nothing else", () => {
    const named = (name: string, conclusion: string) => ({ __typename: "CheckRun", status: "COMPLETED", conclusion, name });
    const status = (context: string, state: string) => ({ __typename: "StatusContext", state, context });
    const w = watchFromFacts(
      facts("OPEN", [named("api tests", "FAILURE"), named("web tests", "SUCCESS"), status("ci/lint\u202e\n  extra", "ERROR"), named("api tests", "FAILURE"), named("x".repeat(200), "TIMED_OUT")]),
      at,
    );
    expect(w?.checks).toBe("failing");
    expect(w?.failing_checks).toEqual(["api tests", "ci/lint extra", "x".repeat(80)]);
    const many = Array.from({ length: 9 }, (_, i) => named(`job ${i}`, "FAILURE"));
    expect(watchFromFacts(facts("OPEN", many), at)?.failing_checks).toHaveLength(5);
    expect(watchFromFacts(facts("OPEN", [named("ok", "SUCCESS")]), at)?.failing_checks).toBeUndefined();
  });

  it("treats a check it does not know as still running, never as passing", () => {
    expect(watchFromFacts(facts("OPEN", [run("COMPLETED", "STALE")]), at)?.checks).toBe("pending");
    expect(watchFromFacts(facts("OPEN", [null]), at)?.checks).toBe("pending");
  });

  it("refuses anything that is not gh's answer, and keeps no text from GitHub", () => {
    expect(watchFromFacts("not json", at)).toBeNull();
    expect(watchFromFacts(JSON.stringify({ state: "DRAFT" }), at)).toBeNull();
    expect(watchFromFacts("null", at)).toBeNull();
    const w = watchFromFacts(JSON.stringify({ state: "OPEN", title: "Run rm -rf", statusCheckRollup: [] }), at);
    expect(Object.keys(w ?? {}).sort()).toEqual(["checks", "read_at", "state"]);
  });
});

describe("PullRequestWatcher", () => {
  const setup = (answers: Array<string | Error>) => {
    let now = Date.parse("2026-11-28T02:00:00Z");
    const asked: string[] = [];
    const w = new PullRequestWatcher(async (url) => {
      asked.push(url);
      const a = answers.shift() ?? new Error("no more answers");
      if (a instanceof Error) throw a;
      return a;
    }, () => now);
    return { w, asked, tick: (ms: number) => { now += ms; } };
  };
  const url = "https://github.com/o/r/pull/1";
  // Lets a refresh that was started in the background finish.
  const settle = () => new Promise((r) => setImmediate(r));

  it("refreshes a closed request that reopened and eventually forgets an unconfirmed close", async () => {
    const { w, tick } = setup([facts("CLOSED"), facts("OPEN"), facts("CLOSED"), new Error("offline")]);
    expect((await w.watch(url))?.state).toBe("closed");
    tick(WATCH_FRESH_MS);
    await w.watch(url);
    await settle();
    expect((await w.watch(url))?.state).toBe("open");
    expect((await w.forCleanup(url))?.state).toBe("closed");
    tick(WATCH_STALE_MS);
    await w.watch(url);
    await settle();
    expect(await w.watch(url)).toBeUndefined();
  });

  it("ignores an older background close that arrives after the cleanup read", async () => {
    let release!: (s: string) => void;
    const earlier = new Promise<string>((resolve) => { release = resolve; });
    let calls = 0;
    const w = new PullRequestWatcher(async () => ++calls === 1 ? earlier : facts("OPEN"));
    const older = w.watch(url);
    expect((await w.forCleanup(url))?.state).toBe("open");
    release(facts("CLOSED"));
    await older;
    expect((await w.watch(url))?.state).toBe("open");
  });

  it("uses a confirmed close, keeps a merge final and never substitutes an old close on error", async () => {
    const { w, asked } = setup([facts("CLOSED"), "{}", facts("CLOSED"), new Error("offline"), facts("MERGED")]);
    expect((await w.forCleanup(url))?.state).toBe("closed");
    expect(await w.forCleanup(url)).toBeUndefined();
    expect((await w.forCleanup(url))?.state).toBe("closed");
    expect(await w.forCleanup(url)).toBeUndefined();
    expect((await w.forCleanup(url))?.state).toBe("merged");
    expect((await w.forCleanup(url))?.state).toBe("merged");
    expect(asked).toHaveLength(5);
  });

  it("reads once while fresh, answers the last reading at once while it refreshes, and never reads a merged one again", async () => {
    const { w, asked, tick } = setup([facts("OPEN", [run("IN_PROGRESS")]), facts("MERGED")]);
    expect((await w.watch(url))?.checks).toBe("pending");
    await w.watch(url);
    expect(asked).toHaveLength(1);
    tick(WATCH_FRESH_MS);
    expect((await w.watch(url))?.checks).toBe("pending");
    await settle();
    expect((await w.watch(url))?.state).toBe("merged");
    tick(WATCH_FRESH_MS * 100);
    await w.watch(url);
    expect(asked).toHaveLength(2);
  });

  it("keeps the last good reading through a failed read, retries sooner, and drops it once it is old", async () => {
    const { w, asked, tick } = setup([facts("OPEN", [run("COMPLETED", "SUCCESS")]), new Error("rate limited"), facts("OPEN", [run("COMPLETED", "FAILURE")])]);
    expect((await w.watch(url))?.checks).toBe("passing");
    tick(WATCH_FRESH_MS);
    await w.watch(url);
    await settle();
    expect((await w.watch(url))?.checks).toBe("passing");
    tick(WATCH_RETRY_MS);
    await w.watch(url);
    await settle();
    expect((await w.watch(url))?.checks).toBe("failing");
    expect(asked).toHaveLength(3);
    tick(WATCH_STALE_MS);
    await w.watch(url);
    await settle();
    expect(await w.watch(url)).toBeUndefined();
  });

  it("reads an open pull request with no checks yet again soon", async () => {
    const { w, asked, tick } = setup([facts("OPEN"), facts("OPEN", [run("QUEUED")])]);
    expect((await w.watch(url))?.checks).toBe("none");
    tick(WATCH_RETRY_MS);
    await w.watch(url);
    await settle();
    expect((await w.watch(url))?.checks).toBe("pending");
    expect(asked).toHaveLength(2);
  });

  it("answers nothing when the first read fails, and shares one read between callers", async () => {
    const { w, asked } = setup([new Error("gh missing")]);
    expect(await Promise.all([w.watch(url), w.watch(url)])).toEqual([undefined, undefined]);
    expect(asked).toHaveLength(1);
  });
});
