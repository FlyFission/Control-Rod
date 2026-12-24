import { test } from "node:test";
import assert from "node:assert/strict";
import { daemonRestarts } from "../lib/daemon-restarts.mjs";

// QA 2026-12-11 (#438): a killed run daemon was never started again, so every queued card waited
// until a person ran `controlrod restart`, and `status` still said Running.
test("a daemon that dies after running a while is always started again after a second", () => {
  const r = daemonRestarts();
  for (let i = 0; i < 20; i++) assert.equal(r.next(5 * 60_000), 1000);
});

test("one that keeps dying right away backs off, then is left stopped", () => {
  const r = daemonRestarts({ limit: 5 });
  assert.deepEqual([1, 2, 3, 4, 5].map(() => r.next(200)), [1000, 2000, 4000, 8000, 16000]);
  assert.equal(r.next(200), null);
});

test("a healthy run in between resets the count", () => {
  const r = daemonRestarts({ limit: 2 });
  assert.equal(r.next(100), 1000);
  assert.equal(r.next(100), 2000);
  assert.equal(r.next(120_000), 1000);
  assert.equal(r.next(100), 1000);
  assert.equal(r.next(100), 2000);
  assert.equal(r.next(100), null);
});
