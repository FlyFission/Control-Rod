import { describe, expect, it } from "vitest";
import type { Run } from "../../api/types.js";
import { timeline, intervalText } from "./timelineModel.js";

const at = (seconds: number) => new Date(seconds * 1000).toISOString();
function run(id: string, fields: Partial<Run> = {}): Run {
  return {
    id, package_id: "WP-1", package_revision: 2, role: "author", agent_baseline: "writer", round: 1,
    runtime: { kind: "local", provider: "claude", model: "default" }, schema_version: "0.1.0",
    status: "succeeded", queued_at: at(0), started_at: at(10), finished_at: at(40), ...fields,
  };
}

describe("card run timeline", () => {
  it("uses wall time across overlapping attempts, separates wait from work and keeps the input order untouched", () => {
    const runs = [run("second", { queued_at: at(20), started_at: at(38), finished_at: at(60) }), run("first")];
    const t = timeline(runs, 2, atMs);
    expect(t.rows.map(r => r.run.id)).toEqual(["first", "second"]);
    expect(t.elapsed).toBe(60000);
    expect(t.rows[1]).toMatchObject({ offset: 20000, wait: 18000, work: 22000 });
    expect(t.longest?.run.id).toBe("first");
    expect(t.longestWait?.run.id).toBe("second");
    expect(runs[0]!.id).toBe("second");
  });

  it("keeps intentional gaps, counts a queued run only as waiting and separates revisions", () => {
    const queued = run("q", { status: "queued", queued_at: at(70) });
    delete queued.started_at;
    delete queued.finished_at;
    const t = timeline([run("old", { package_revision: 1, finished_at: at(800) }), run("a"), queued], 2, atMs);
    expect(t.rows).toHaveLength(2);
    expect(t.rows[1]).toMatchObject({ offset: 70000, wait: 30000, work: null });
    expect(t.elapsed).toBe(atMs);
    expect(t.longestWait?.run.id).toBe("q");
  });

  it("counts a recorded failure before dispatch as queue time only, including after retry", () => {
    const held = run("held", { status: "failed", label: "Not started", finished_at: at(5) });
    delete held.started_at;
    const t = timeline([held, run("next", { queued_at: at(6), requeue_of: "held" })], 2, atMs);
    expect(t.rows[0]).toMatchObject({ wait: 5000, work: null });
    expect(t.elapsed).toBe(40000);
    expect(t.longest?.run.id).toBe("next");
  });

  it("counts a run stopped while it was queued as queue time only, and keeps the later runs' timings", () => {
    const stopped = run("stopped", { status: "stopped", finished_at: at(5) });
    delete stopped.started_at;
    const t = timeline([stopped, run("next", { queued_at: at(6), requeue_of: "stopped" })], 2, atMs);
    expect(t.rows[0]).toMatchObject({ wait: 5000, work: null });
    expect(t.elapsed).toBe(40000);
    expect(t.longest?.run.id).toBe("next");
  });

  it("never extends a terminal run to now or invents a wait from incomplete times", () => {
    const ended = run("ended");
    delete ended.finished_at;
    const missing = run("missing");
    delete missing.started_at;
    for (const bad of [ended, missing, run("backwards", { started_at: at(60) }), run("bad", { queued_at: "?" })]) {
      const t = timeline([bad, run("known")], 2, atMs);
      expect(t.elapsed).toBeNull();
      expect(t.longest).toBeUndefined();
      expect(t.rows.find(r => r.run.id === bad.id)?.work).toBeNull();
    }
  });

  it("uses now only for a live run and never displays a negative duration", () => {
    const live = run("now", { status: "running" });
    delete live.finished_at;
    expect(timeline([live], 2, atMs).rows[0]?.work).toBe(90000);
    expect(timeline([live], 2, 5000).elapsed).toBeNull();
    expect(intervalText(0)).toBe("0s");
    expect(intervalText(800)).toBe("<1s");
    expect(intervalText(62000)).toBe("1m 2s");
    expect(intervalText(3661000)).toBe("1h 1m");
  });
});
const atMs = 100000;
