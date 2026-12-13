import { request } from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RUN_ACTIVITY_EVENT, type RunActivityNotice, bus } from "../src/events.js";
import {
  RUN_LOG_EVENT, RUN_LOG_TOTAL_HEADER, RUNTIMES_EVENT, RUNTIMES_NOTICE_MIN_MS, type RunLogNotice,
  noteDaemonClaim, resetDaemonPresence, resetLiveRuns,
} from "../src/live-frames.js";
import { MAX_LOG_LINES, MAX_RUN_LOG_LINES } from "../src/work.js";
import { type DaemonReply } from "./counted-check.js";
import { type Harness, ORIGIN, VirtualAuthenticator, claims, daemonHeaders, signIn, startHarness, withClaim } from "./harness.js";

/**
 * The stream's data-carrying frames (live-frames.ts): a log batch's stored lines with a cursor that
 * continues the log read, the events a batch stored, the heartbeat's cursors, the runtimes frame,
 * and that every frame goes only to the organization that owns the run.
 */
let h: Harness;
let cookie: string;
let port = 0;
const HEARTBEAT_MS = 300;
beforeAll(async () => {
  h = await startHarness({ heartbeatMs: HEARTBEAT_MS });
  cookie = await signIn(h.app, new VirtualAuthenticator());
  await h.app.listen({ port: 0, host: "127.0.0.1" });
  port = (h.app.server.address() as { port: number }).port;
}, 120_000);
afterAll(async () => h?.stop());
afterEach(() => vi.useRealTimers());

const asOwner = (method: "GET" | "POST", url: string, payload?: unknown) =>
  h.app.inject({ method, url, headers: { cookie, ...(method === "GET" ? {} : { origin: ORIGIN }) }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const asDaemon = async (url: string, payload: unknown): Promise<DaemonReply> =>
  await h.app.inject({ method: "POST", url, headers: daemonHeaders, payload: withClaim(url, payload as Record<string, unknown>) }) as DaemonReply;

async function freshRun() {
  await h.admin.query("update runs set status = 'stopped' where status in ('queued', 'running')");
  const c = await asOwner("POST", "/captures", { lane: "internal", text: "A request whose agent prints" });
  expect(c.statusCode, c.body).toBe(201);
  const pkg = (c.json() as { id: string }).id;
  const cl = await asDaemon("/runner/claim", { runtimes: ["fake"] });
  expect(cl.statusCode, cl.body).toBe(200);
  const job = cl.json() as { run: { id: string }; claim: { token: string } };
  claims.set(job.run.id, job.claim.token);
  const feed = async (lines: string[], extra: Record<string, unknown> = {}) => {
    const r = await asDaemon(`/runner/runs/${job.run.id}/log`, { lines, ...extra });
    expect(r.statusCode, r.body).toBe(200);
  };
  const read = () => asOwner("GET", `/packages/${pkg}/runs/${job.run.id}/log`);
  return { id: job.run.id, pkg, feed, read };
}

/** Everything one kind of bus notice carries while `fn` runs. */
async function heard<T>(event: string, fn: () => Promise<void>): Promise<T[]> {
  const got: T[] = [];
  const on = (n: T) => got.push(n);
  bus.on(event, on);
  try {
    await fn();
  } finally {
    bus.off(event, on);
  }
  return got;
}

const WEB = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../apps/web/src");
type LivePatch = { patchRunLog: (held: unknown, frame: unknown) => unknown };
const livePatch = async () => (await import(pathToFileURL(join(WEB, "lib/livePatch.ts")).href)) as LivePatch;

describe("run-log frames", () => {
  it("carry a batch's stored, masked lines with a cursor that continues the log read", async () => {
    const run = await freshRun();
    const token = "ghp_" + "Zx78".repeat(9);
    const first = await heard<RunLogNotice>(RUN_LOG_EVENT, () => run.feed(["one", `push https://x:${token}@github.com/a/b`]));
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ orgId: "org_local", runId: run.id, packageId: run.pkg, from: 0, total: 2, stored: 2 });
    expect(JSON.stringify(first[0])).not.toContain(token);
    expect(first[0]!.lines![1]).toContain("[secret hidden]");
    const read = await run.read();
    expect(read.headers[RUN_LOG_TOTAL_HEADER]).toBe("2");
    expect((read.json() as { lines: string[] }).lines).toEqual(first[0]!.lines);
    const second = await heard<RunLogNotice>(RUN_LOG_EVENT, () => run.feed(["three"]));
    expect(second[0]).toMatchObject({ from: 2, total: 3, stored: 3, lines: ["three"] });
    // A heartbeat with no lines sends no log frame.
    expect(await heard<RunLogNotice>(RUN_LOG_EVENT, () => run.feed([]))).toHaveLength(0);
  });

  it("let a client that applies them hold exactly what a read returns, through trimming", async () => {
    const { patchRunLog } = await livePatch();
    const run = await freshRun();
    let held = { lines: [] as string[], total: 0 };
    const batch = MAX_LOG_LINES;
    const batches = Math.ceil((MAX_RUN_LOG_LINES + batch) / batch);
    for (let b = 0; b < batches; b++) {
      const lines = Array.from({ length: batch }, (_, i) => `line ${b * batch + i}`);
      const got = await heard<RunLogNotice>(RUN_LOG_EVENT, () => run.feed(lines));
      const next = patchRunLog(held, got[0]);
      expect(next, `batch ${b}`).not.toBe("gap");
      held = next as typeof held;
    }
    const read = await run.read();
    const lines = (read.json() as { lines: string[] }).lines;
    expect(lines.length).toBe(MAX_RUN_LOG_LINES);
    expect(held.lines).toEqual(lines);
    expect(String(held.total)).toBe(read.headers[RUN_LOG_TOTAL_HEADER]);
  }, 60_000);

  it("keep a private key hidden when it spans three batches", async () => {
    const run = await freshRun();
    const got = await heard<RunLogNotice>(RUN_LOG_EVENT, async () => {
      await run.feed(["$ cat id_rsa", "-----BEGIN OPENSSH PRIVATE KEY-----"]);
      await run.feed(["b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW"]);
      await run.feed(["QyNTUxOQAAACDx1Mh3vQe0kq8Z9Xq3h2Y8pRrWm4cJt7f5nL2aB9eKfQAAAJgbL0n1Gy9J", "-----END OPENSSH PRIVATE KEY-----", "$ echo done"]);
    });
    const shown = got.flatMap((n) => n.lines ?? []).join("\n");
    expect(shown).not.toMatch(/b3BlbnNzaC1rZXkt|QyNTUxOQAAACDx1/);
    expect(shown).toContain("$ echo done");
    expect(JSON.stringify((await run.read()).json())).not.toMatch(/b3BlbnNzaC1rZXkt|QyNTUxOQAAACDx1/);
  });
});

describe("frames too large to carry", () => {
  it("leave out a batch too large for a frame, so views read it, and keep one that only looks large", async () => {
    const run = await freshRun();
    // 300,000 bytes of lines: past RUN_LOG_FRAME_MAX_BYTES, so the frame carries only the cursor.
    const big = await heard<RunLogNotice>(RUN_LOG_EVENT, () => run.feed(Array.from({ length: 100 }, (_, i) => `${i} `.padEnd(3000, "x"))));
    expect(big).toHaveLength(1);
    expect(big[0]).toMatchObject({ from: 0, total: 100, stored: 100 });
    expect(big[0]!.lines).toBeUndefined();
    // 100,000 ASCII bytes: more than the cheap length check passes, well under the limit in bytes.
    const fits = await heard<RunLogNotice>(RUN_LOG_EVENT, () => run.feed(Array.from({ length: 100 }, (_, i) => `${i} `.padEnd(1000, "y"))));
    expect(fits[0]).toMatchObject({ from: 100, total: 200 });
    expect(fits[0]!.lines).toHaveLength(100);
    // Events past RUN_EVENTS_FRAME_MAX_BYTES: the frame carries the sequence only.
    const at = new Date().toISOString();
    const events = Array.from({ length: 40 }, (_, i) => ({ kind: "message", at, text: `${i} `.padEnd(2000, "z") }));
    const act = await heard<RunActivityNotice>(RUN_ACTIVITY_EVENT, () => run.feed([], { events, events_from: 0 }));
    expect(act).toHaveLength(1);
    expect(act[0]).toMatchObject({ runId: run.id, maxSeq: 40 });
    expect(act[0]!.events).toBeUndefined();
  });
});

describe("run-activity frames", () => {
  it("carry the masked events a batch stored, with their sequence", async () => {
    const run = await freshRun();
    const token = "ghp_" + "Qw12".repeat(9);
    const at = new Date().toISOString();
    const got = await heard<RunActivityNotice>(RUN_ACTIVITY_EVENT, async () => {
      await run.feed(["x"], { events: [{ kind: "message", at, text: "first" }, { kind: "message", at, text: `printed ${token}` }], events_from: 0 });
      // A redelivery of the same batch stores nothing, and says nothing.
      await run.feed([], { events: [{ kind: "message", at, text: "first" }, { kind: "message", at, text: `printed ${token}` }], events_from: 0 });
      await run.feed([], { events: [{ kind: "message", at, text: "third" }], events_from: 2 });
    });
    expect(got).toHaveLength(2);
    expect(got[0]).toMatchObject({ orgId: "org_local", runId: run.id, maxSeq: 2 });
    expect(got[0]!.events!.map((e) => e.seq)).toEqual([1, 2]);
    expect(JSON.stringify(got)).not.toContain(token);
    expect(got[1]!.events!.map((e) => (e.event as { text: string }).text)).toEqual(["third"]);
    const read = await asOwner("GET", `/packages/${run.pkg}/runs/${run.id}/events`);
    expect((read.json() as { events: unknown[] }).events).toEqual([...got[0]!.events!, ...got[1]!.events!]);
  });
});

interface Frame { event?: string; data?: string }
/** Collects stream frames for `ms`. */
function listen(ms: number, during?: () => void): Promise<Frame[]> {
  return new Promise((resolveFrames, reject) => {
    const frames: Frame[] = [];
    let buf = "";
    const req = request({ host: "127.0.0.1", port, path: "/events/stream", headers: { cookie } }, (res) => {
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        buf += chunk;
        let i: number;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const f: Frame = {};
          for (const line of block.split("\n")) {
            if (line.startsWith("event: ")) f.event = line.slice(7);
            else if (line.startsWith("data: ")) f.data = line.slice(6);
          }
          if (f.event) frames.push(f);
          if (f.event === "checkpoint") during?.();
        }
      });
    });
    req.on("error", (e) => (e.message.includes("socket hang up") ? resolveFrames(frames) : reject(e)));
    setTimeout(() => {
      req.destroy();
      resolveFrames(frames);
    }, ms);
    req.end();
  });
}

describe("tenant isolation on the stream", () => {
  it("sends a run frame only to the organization that owns the run, without naming it", async () => {
    const frames = await listen(600, () => {
      const base = { runId: "R-x", packageId: "C-x", from: 0, total: 1, stored: 1, lines: ["secret of the other org"] };
      bus.emit(RUN_LOG_EVENT, { ...base, orgId: "org_second" } satisfies RunLogNotice);
      bus.emit(RUN_ACTIVITY_EVENT, { orgId: "org_second", runId: "R-x", packageId: "C-x", maxSeq: 1, events: [{ seq: 1, event: { text: "other" } }] } satisfies RunActivityNotice);
      bus.emit(RUN_LOG_EVENT, { ...base, lines: ["mine"], orgId: "org_local" } satisfies RunLogNotice);
    });
    const runFrames = frames.filter((f) => f.event === RUN_LOG_EVENT || f.event === RUN_ACTIVITY_EVENT);
    expect(runFrames).toHaveLength(1);
    expect(JSON.parse(runFrames[0]!.data!)).toEqual({ runId: "R-x", packageId: "C-x", from: 0, total: 1, stored: 1, lines: ["mine"] });
    expect(JSON.stringify(frames)).not.toContain("other");
  });

  it("puts only the caller's organization's run cursors in the heartbeat, with the daemon's last claim", async () => {
    resetLiveRuns();
    const run = await freshRun();
    await run.feed(["a", "b"], { events: [{ kind: "message", at: new Date().toISOString(), text: "e" }], events_from: 0 });
    const frames = await listen(HEARTBEAT_MS * 3);
    const beats = frames.filter((f) => f.event === "heartbeat").map((f) => JSON.parse(f.data!) as { daemon_seen_at?: string; runs: { runId: string; log: number; events: number }[] });
    expect(beats.length).toBeGreaterThan(0);
    expect(beats.at(-1)!.runs).toEqual([{ runId: run.id, packageId: run.pkg, log: 2, events: 1 }]);
    expect(beats.at(-1)!.daemon_seen_at).toBeDefined();
    // A run of another organization is never listed.
    bus.emit(RUN_LOG_EVENT, { orgId: "org_second", runId: "R-other", packageId: "C-other", from: 0, total: 5, stored: 5 } satisfies RunLogNotice);
    const later = (await listen(HEARTBEAT_MS * 3)).filter((f) => f.event === "heartbeat");
    expect(JSON.stringify(later)).not.toContain("R-other");
  });
});

describe("runtimes frames", () => {
  it("say a daemon came back at once, and a changed report at most once per interval with the last change kept", () => {
    vi.useFakeTimers();
    resetDaemonPresence();
    const sent: unknown[] = [];
    const on = (p: unknown) => sent.push(p);
    bus.on(RUNTIMES_EVENT, on);
    try {
      noteDaemonClaim({ runtime_status: ["a"] });
      expect(sent).toHaveLength(1); // the daemon is here (it was not)
      vi.advanceTimersByTime(2000);
      noteDaemonClaim({ runtime_status: ["a"] });
      expect(sent).toHaveLength(1); // nothing changed
      vi.advanceTimersByTime(2000);
      noteDaemonClaim({ runtime_status: ["b"] });
      noteDaemonClaim({ runtime_status: ["c"] });
      expect(sent).toHaveLength(1); // changed, but inside the interval
      vi.advanceTimersByTime(RUNTIMES_NOTICE_MIN_MS);
      expect(sent).toHaveLength(2); // the trailing frame
      vi.advanceTimersByTime(60_000);
      noteDaemonClaim({ runtime_status: ["c"] });
      expect(sent).toHaveLength(3); // back after a silence
    } finally {
      bus.off(RUNTIMES_EVENT, on);
      resetDaemonPresence();
    }
  });
});
