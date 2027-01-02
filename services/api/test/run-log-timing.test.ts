import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Harness, ORIGIN, VirtualAuthenticator, claims, daemonHeaders, signIn, startHarness, withClaim } from "./harness.js";

/**
 * What one heartbeat's log append costs when lines are long: 200 batches of 25 lines of 20 KiB
 * each (100 MB sent) to one run, timing each append and one read of the log afterwards. It sends a
 * lot, so it runs only when asked:
 *   RUN_LOG_TIMING=1 CONTROLROD_TEST_PG_DIR=... pnpm -C services/api test -- run-log-timing
 */
const wanted = process.env["RUN_LOG_TIMING"] === "1";
let h: Harness;
let cookie: string;
beforeAll(async () => {
  if (!wanted) return;
  h = await startHarness();
  cookie = await signIn(h.app, new VirtualAuthenticator());
}, 120_000);
afterAll(async () => h?.stop());

describe.skipIf(!wanted)("the cost of a log append with long lines", () => {
  it("reports total and slowest append for 200 batches of 25 lines of 20 KiB", async () => {
    const c = await h.app.inject({ method: "POST", url: "/captures", headers: { cookie, origin: ORIGIN }, payload: { lane: "internal", text: "A request whose agent prints long lines" } });
    expect(c.statusCode, c.body).toBe(201);
    const claimUrl = "/runner/claim";
    const cl = await h.app.inject({ method: "POST", url: claimUrl, headers: daemonHeaders, payload: withClaim(claimUrl, { runtimes: ["fake"] }) });
    expect(cl.statusCode, cl.body).toBe(200);
    const job = cl.json() as { run: { id: string }; claim: { token: string } };
    claims.set(job.run.id, job.claim.token);
    const url = `/runner/runs/${job.run.id}/log`;
    const times: number[] = [];
    const started = performance.now();
    for (let b = 0; b < 200; b++) {
      const lines = Array.from({ length: 25 }, (_, i) => `${String(b * 25 + i).padStart(5, "0")} ` + "x".repeat(20 * 1024 - 6));
      const payload = withClaim(url, { lines });
      const t = performance.now();
      const r = await h.app.inject({ method: "POST", url, headers: daemonHeaders, payload });
      times.push(performance.now() - t);
      expect(r.statusCode, r.body).toBe(200);
    }
    const total = performance.now() - started;
    const stored = (await h.admin.query<{ n: number; bytes: string }>("select cardinality(log) n, (select sum(octet_length(x)) from unnest(log) x) bytes from run_log_snapshots where id = $1", [job.run.id])).rows[0]!;
    const sorted = [...times].sort((a, b) => a - b);
    const t0 = performance.now();
    const read = await h.app.inject({ method: "GET", url: `/packages/${(c.json() as { id: string }).id}/runs/${job.run.id}/log`, headers: { cookie } });
    const readMs = performance.now() - t0;
    console.log(`RUN_LOG_TIMING total=${total.toFixed(0)}ms slowest=${sorted.at(-1)!.toFixed(1)}ms median=${sorted[100]!.toFixed(1)}ms p95=${sorted[190]!.toFixed(1)}ms stored_lines=${stored.n} stored_bytes=${stored.bytes} read_status=${read.statusCode} read_ms=${readMs.toFixed(0)} read_bytes=${read.body.length}`);
    expect(stored.n).toBeGreaterThan(0);
  }, 600_000);
});
