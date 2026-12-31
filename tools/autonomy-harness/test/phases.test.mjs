import { test } from "node:test";
import assert from "node:assert/strict";
import { scenarioClock } from "../lib/phases.mjs";

test("a stalled step is visible before completion and the report preserves failed steps", async () => {
  const log = [];
  const clock = scenarioClock("example", line => log.push(line));
  const call = clock.time("setup", async () => {
    assert.match(log[0], /example.*setup/);
    return "ready";
  });
  assert.equal(await call, "ready");
  const error = new Error("no daemon");
  await assert.rejects(clock.time("restart", () => { throw error; }), error);
  assert.deepEqual(clock.phases.map(p => [p.name, p.outcome]), [["setup", "ok"], ["restart", "failed"]]);
  assert.ok(clock.phases.every(p => Number.isFinite(p.ms) && p.ms >= 0));
});
