import { liveRunModel } from "../src/terminal-status.js";
import { roleUrl, WRITER } from "../src/db/roles.js";
import { migrate, MIGRATIONS } from "../src/db/migrate.js";
import { CHAT_PLACE_DOWN_SQL } from "../src/db/migrations/036-chat-place.js";
import { RUN_LOG_CHUNKS_DOWN_SQL } from "../src/db/migrations/035-run-log-chunks.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { type DaemonReply } from "./counted-check.js";
import { type Harness, TEST_ROLE_SECRETS, ORIGIN, VirtualAuthenticator, claims, daemonHeaders, signIn, startHarness, withClaim } from "./harness.js";
import { LOG_TRIMMED, MAX_RUN_LOG_BYTES, RUN_ROW_COLUMNS, MAX_RUN_LOG_LINES, MAX_RUN_LOG_LINE_BYTES, cutLogLine } from "../src/work.js";

/** What one run keeps of its raw log: a long line, the whole log's bytes, its line count, and what a reader is told about changes. */
let h: Harness;
let cookie: string;
beforeAll(async () => {
  h = await startHarness();
  cookie = await signIn(h.app, new VirtualAuthenticator());
}, 120_000);
afterAll(async () => h?.stop());

const asOwner = (method: "GET" | "POST", url: string, payload?: unknown, extra: Record<string, string> = {}) =>
  h.app.inject({ method, url, headers: { cookie, ...extra, ...(method === "GET" ? {} : { origin: ORIGIN }) }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const asDaemon = async (url: string, payload: unknown): Promise<DaemonReply> =>
  await h.app.inject({ method: "POST", url, headers: daemonHeaders, payload: withClaim(url, payload as Record<string, unknown>) }) as DaemonReply;

/** A fresh running run, and the URLs to feed and read its log. */
async function freshRun() {
  await h.admin.query("update runs set status = 'stopped' where status in ('queued', 'running')");
  const c = await asOwner("POST", "/captures", { lane: "internal", text: "A request whose agent prints a lot" });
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
  const stored = async () => (await h.admin.query<{ log: string[] }>("select log from run_log_snapshots where id = $1", [job.run.id])).rows[0]!.log;
  const read = (headers: Record<string, string> = {}) => asOwner("GET", `/packages/${pkg}/runs/${job.run.id}/log`, undefined, headers);
  return { id: job.run.id, feed, stored, read };
}
// Seed history on the schema that allowed array updates, then run the real upgrade.
async function seedLegacy(id: string, lines: string[]) {
  await h.admin.query(CHAT_PLACE_DOWN_SQL);
  await h.admin.query(RUN_LOG_CHUNKS_DOWN_SQL);
  await h.admin.query("update runs set log = $2 where id = $1", [id, lines]);
  await migrate(h.admin);
}

const bytes = (s: string) => Buffer.byteLength(s, "utf8");

describe("one long line (API-10)", () => {
  it("keeps a 300 KiB line up to 256 KiB, and the reader gets those bytes", async () => {
    const run = await freshRun();
    await run.feed(["a".repeat(300 * 1024), "short"]);
    const log = await run.stored();
    expect(log).toHaveLength(2);
    expect(log[0]!.length).toBe(MAX_RUN_LOG_LINE_BYTES);
    expect(log[1]).toBe("short");
    const got = await run.read();
    expect(got.statusCode).toBe(200);
    expect((got.json() as { lines: string[] }).lines[0]!.length).toBe(MAX_RUN_LOG_LINE_BYTES);
  });

  it("cuts on a character boundary: a two-byte character across the limit is dropped whole", async () => {
    const run = await freshRun();
    await run.feed(["a".repeat(MAX_RUN_LOG_LINE_BYTES - 1) + "é" + "tail"]);
    const [line] = await run.stored();
    expect(line).toBe("a".repeat(MAX_RUN_LOG_LINE_BYTES - 1));
    expect(line).not.toContain("�");
  });

  it("never splits a surrogate pair: a four-byte character across the limit is dropped whole", async () => {
    const run = await freshRun();
    for (const lead of [1, 2, 3]) {
      await run.feed(["a".repeat(MAX_RUN_LOG_LINE_BYTES - lead) + "😀😀"]);
    }
    const log = await run.stored();
    expect(log.map((l) => bytes(l))).toEqual([MAX_RUN_LOG_LINE_BYTES - 1, MAX_RUN_LOG_LINE_BYTES - 2, MAX_RUN_LOG_LINE_BYTES - 3]);
    for (const l of log) expect(l).not.toContain("�");
    // A line that fits exactly keeps its last four-byte character.
    const fits = "a".repeat(MAX_RUN_LOG_LINE_BYTES - 4) + "😀";
    expect(cutLogLine(fits + "x")).toBe(fits);
  });

  it("counts bytes, not characters: 200,000 three-byte characters keep 87,381 of them", async () => {
    const run = await freshRun();
    await run.feed(["€".repeat(200_000)]);
    const [line] = await run.stored();
    expect([...line!].length).toBe(Math.floor(MAX_RUN_LOG_LINE_BYTES / 3));
    expect(bytes(line!)).toBeLessThanOrEqual(MAX_RUN_LOG_LINE_BYTES);
  });
});

describe("the whole log's bytes (API-10)", () => {
  it("drops the oldest lines past 16 MiB, keeps the newest, and says so in the first line", async () => {
    const run = await freshRun();
    const pad = "p".repeat(200 * 1024 - 8);
    for (let b = 0; b < 10; b++) await run.feed(Array.from({ length: 10 }, (_, i) => `${String(b * 10 + i).padStart(5, "0")} ${pad}`));
    const log = await run.stored();
    expect(log[0]).toBe(LOG_TRIMMED);
    expect(log.filter((l) => l === LOG_TRIMMED)).toHaveLength(1);
    const total = log.reduce((n, l) => n + bytes(l), 0);
    expect(total).toBeLessThanOrEqual(MAX_RUN_LOG_BYTES);
    expect(total).toBeGreaterThan(MAX_RUN_LOG_BYTES - 200 * 1024 - 1);
    expect(log.length).toBeLessThan(MAX_RUN_LOG_LINES);
    // What is left is the newest lines, in order and with none missing.
    const ids = log.slice(1).map((l) => Number(l.slice(0, 5)));
    expect(ids.at(-1)).toBe(99);
    expect(ids).toEqual(ids.map((_, i) => 99 - (ids.length - 1 - i)));
  }, 60_000);

  it("keeps the line limit as before and does not keep a second marker", async () => {
    const run = await freshRun();
    for (let b = 0; b < 12; b++) await run.feed(Array.from({ length: 500 }, (_, i) => `line ${b * 500 + i}`));
    const log = await run.stored();
    expect(log).toHaveLength(MAX_RUN_LOG_LINES);
    expect(log[0]).toBe(LOG_TRIMMED);
    expect(log[1]).toBe(`line ${6000 - (MAX_RUN_LOG_LINES - 1)}`);
    expect(log.at(-1)).toBe("line 5999");
    expect(log.filter((l) => l === LOG_TRIMMED)).toHaveLength(1);
  });

  it("replaces the marker an earlier version wrote, rather than keeping both", async () => {
    const run = await freshRun();
    const old = "[Control Rod kept only the last 4999 lines of this log. The run's events are all kept.]";
    await seedLegacy(run.id, [old, "one", "two"]);
    await run.feed(["three"]);
    expect(await run.stored()).toEqual([LOG_TRIMMED, "one", "two", "three"]);
  });

  it("leaves a log that is within both limits exactly as sent, and a beat with no lines leaves it alone", async () => {
    const run = await freshRun();
    await run.feed(["a", "b"]);
    await run.feed(["c"]);
    await run.feed([], { label: "Thinking" });
    expect(await run.stored()).toEqual(["a", "b", "c"]);
  });

  it("states the new marker in words that are true for both limits", () => {
    expect(LOG_TRIMMED).toContain(`${MAX_RUN_LOG_LINES - 1} lines`);
    expect(LOG_TRIMMED).toContain("16 MiB");
  });
});

describe("a resent batch (API-10)", () => {
  it("records a resent batch's events once, and the log keeps the lines it was sent", async () => {
    const run = await freshRun();
    const events = [{ kind: "message", at: new Date().toISOString(), text: "hello" }];
    await run.feed(["one"], { events, events_from: 0 });
    await run.feed(["one"], { events, events_from: 0 });
    const n = (await h.admin.query<{ n: string }>("select count(*) n from run_events where run_id = $1", [run.id])).rows[0]!.n;
    expect(Number(n)).toBe(1);
    // The contract has no index for lines: the daemon resends only after a failed answer, and the
    // log keeps what each accepted batch carried. The second beat's line is therefore kept too.
    expect(await run.stored()).toEqual(["one", "one"]);
  });
});

describe("reading the log with a validator (API-10)", () => {
  it("answers 304 to a matching If-None-Match, with the tag and no body", async () => {
    const run = await freshRun();
    await run.feed(["one", "two"]);
    const first = await run.read();
    expect(first.statusCode).toBe(200);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    const tag = String(first.headers["etag"]);
    expect(tag).toMatch(/^"[0-9a-f]{32}"$/);
    expect(first.json()).toEqual({ lines: ["one", "two"] });
    for (const sent of [tag, `W/${tag}`, `"nope", ${tag}`, "*"]) {
      const again = await run.read({ "if-none-match": sent });
      expect(again.statusCode, sent).toBe(304);
      expect(again.body).toBe("");
      expect(again.headers["etag"]).toBe(tag);
      expect(again.headers["cache-control"]).toBe("private, no-store");
    }
    const other = await run.read({ "if-none-match": '"0123456789abcdef0123456789abcdef"' });
    expect(other.statusCode).toBe(200);
  });

  it("changes the tag when a line is appended, and when the oldest lines are trimmed", async () => {
    const run = await freshRun();
    await run.feed(["one"]);
    const t1 = String((await run.read()).headers["etag"]);
    await run.feed(["two"]);
    const afterAppend = await run.read({ "if-none-match": t1 });
    expect(afterAppend.statusCode).toBe(200);
    const t2 = String(afterAppend.headers["etag"]);
    expect(t2).not.toBe(t1);
    expect((await run.read({ "if-none-match": t2 })).statusCode).toBe(304);
    // Fill to the line limit with lines that stay equal in count and size, then trim by one more.
    for (let b = 0; b < 10; b++) await run.feed(Array.from({ length: 500 }, (_, i) => `l${String(b * 500 + i).padStart(5, "0")}`));
    const full = String((await run.read()).headers["etag"]);
    await run.feed(["l99999"]);
    const trimmed = await run.read({ "if-none-match": full });
    expect(trimmed.statusCode).toBe(200);
    expect(String(trimmed.headers["etag"])).not.toBe(full);
    const lines = (trimmed.json() as { lines: string[] }).lines;
    expect(lines[0]).toBe(LOG_TRIMMED);
    expect(lines.at(-1)).toBe("l99999");
  });

  it("changes the tag when a trim swaps the first kept line for another of the same size", async () => {
    const run = await freshRun();
    // Over the byte budget by exactly the same amount each time: the count and total stay equal.
    const line = (i: number) => String(i).padStart(5, "0") + "z".repeat(MAX_RUN_LOG_LINE_BYTES - 5);
    // Fed 16 lines at a time: 64 separate beats of 256 KiB each took over the default 5 s on a slow machine.
    for (let i = 0; i < 64; i += 16) await run.feed([line(i), ...Array.from({ length: 15 }, (_, k) => line(i + k + 1))]);
    const before = String((await run.read()).headers["etag"]);
    await run.feed([line(64)]);
    const after = await run.read({ "if-none-match": before });
    expect(after.statusCode).toBe(200);
    expect(String(after.headers["etag"])).not.toBe(before);
  }, 60_000);

  it("refuses to tell a caller about a run that is not theirs, whatever tag they send", async () => {
    const run = await freshRun();
    const res = await asOwner("GET", `/packages/WP-nope/runs/${run.id}/log`, undefined, { "if-none-match": "*" });
    expect(res.statusCode).toBe(404);
  });
});

describe("the columns a run's code reads (API-10)", () => {
  it("RUN_ROW_COLUMNS is every column of runs but log", async () => {
    const real = (await h.admin.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_schema = current_schema() and table_name = 'runs' and column_name <> 'log'")).rows.map((r) => r.column_name).sort();
    const listed = RUN_ROW_COLUMNS.split(",").map((c) => c.trim()).sort();
    expect(listed, "The runs table and RUN_ROW_COLUMNS (services/api/src/work.ts) disagree. A column was added to or removed from runs: add it to (or drop it from) RUN_ROW_COLUMNS, and to the RunRow type if code reads it, or run code will not see it.").toEqual(real);
  });
});

/** Secrets an agent prints are hidden before the log is stored (change record secret-guard). Tokens are built from parts. */
describe("secrets in a run log", () => {
  it("stores and shows a log line with its token hidden, and its events with their text hidden", async () => {
    const run = await freshRun();
    const token = "ghp_" + "Mn34".repeat(9);
    await run.feed([`$ git push https://x:${token}@github.com/a/b`, "OPENAI_API_KEY=sk-proj-" + "a1".repeat(20)], {
      events: [{ kind: "notice", at: new Date().toISOString(), text: `printed ${token}` }], events_from: 0,
    });
    const stored = (await run.stored()).join("\n");
    expect(stored).not.toContain(token);
    expect(stored).not.toContain("a1a1a1a1");
    expect(stored).toContain("[secret hidden]");
    const ev = await h.admin.query<{ body: { text: string } }>("select body from run_events where run_id = $1", [run.id]);
    expect(ev.rows.map((r) => r.body.text).join()).not.toContain(token);
  });

  it("hides a private key printed over lines in two batches", async () => {
    const run = await freshRun();
    await run.feed(["$ cat id_rsa", "-----BEGIN OPENSSH PRIVATE KEY-----", "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW"]);
    await run.feed(["QyNTUxOQAAACDx1Mh3vQe0kq8Z9Xq3h2Y8pRrWm4cJt7f5nL2aB9eKfQAAAJgbL0n1Gy9J", "-----END OPENSSH PRIVATE KEY-----", "$ echo done"]);
    const stored = (await run.stored()).join("\n");
    expect(stored).not.toMatch(/b3BlbnNzaC1rZXkt|QyNTUxOQAAACDx1/);
    expect(stored).toContain("$ echo done");
  });

  it("hides a private key split over two batches that race for the run row", async () => {
    const run = await freshRun();
    await run.feed(["$ cat id_rsa"]);
    // Hold the first batch just after its commit, before any of its after-commit work runs, so the
    // second batch takes the row lock in that gap, as it can when two requests for one run overlap.
    const realQuery = pg.Client.prototype.query;
    const logClients = new WeakSet<object>();
    let reachedCommit!: () => void;
    const committed = new Promise<void>((r) => { reachedCommit = r; });
    let release!: () => void;
    const released = new Promise<void>((r) => { release = r; });
    let armed = true;
    pg.Client.prototype.query = function (this: object, ...args: unknown[]) {
      const text = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string })?.text ?? "";
      const values = Array.isArray(args[1]) ? args[1] : [];
      if (text.includes("controlrod.command") && values.includes("run.log")) logClients.add(this);
      if (armed && text === "commit" && logClients.has(this)) {
        armed = false;
        return (async () => {
          const out = await (realQuery as (...a: unknown[]) => Promise<unknown>).apply(this, args);
          reachedCommit();
          await released;
          return out;
        })();
      }
      return (realQuery as (...a: unknown[]) => unknown).apply(this, args);
    } as typeof realQuery;
    try {
      const first = run.feed(["-----BEGIN OPENSSH PRIVATE KEY-----", "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW"]);
      await committed;
      await run.feed(["QyNTUxOQAAACDx1Mh3vQe0kq8Z9Xq3h2Y8pRrWm4cJt7f5nL2aB9eKfQAAAJgbL0n1Gy9J", "-----END OPENSSH PRIVATE KEY-----", "$ echo done"]);
      release();
      await first;
    } finally {
      armed = false;
      release();
      pg.Client.prototype.query = realQuery;
    }
    const stored = (await run.stored()).join("\n");
    expect(stored).not.toMatch(/b3BlbnNzaC1rZXkt|QyNTUxOQAAACDx1/);
    expect(stored).toContain("$ echo done");
  });

  it("hides a secret on the way out even in a log stored before masking existed", async () => {
    const run = await freshRun();
    const token = "ghp_" + "Pq56".repeat(9);
    await seedLegacy(run.id, [`old line ${token}`]);
    const got = await run.read();
    expect(got.statusCode).toBe(200);
    expect(JSON.stringify(got.json())).not.toContain(token);
  });
});

it("appends without rewriting the first batch and restores the same ordered snapshot", async () => {
  const run = await freshRun();
  await run.feed(["first", "second"]);
  const chunks = async () => (await h.admin.query(
    "select xmin::text, lines from run_log_chunks where run_id = $1 order by first_line", [run.id])).rows;
  const first = await chunks();
  await run.feed(["third"]);
  expect(await chunks()).toEqual([first[0], { xmin: expect.any(String), lines: ["third"] }]);
  expect((await run.read()).json().lines).toEqual(["first", "second", "third"]);
});

it("keeps an old log's cursor and masked stream state across the first chunk", async () => {
  const run = await freshRun();
  const legacy = ["from an older release", "-----BEGIN OPENSSH PRIVATE KEY-----"];
  await seedLegacy(run.id, legacy);
  const previous = await run.read();
  await run.feed(["YWJjZA==", "-----END OPENSSH PRIVATE KEY-----", "done"]);
  const current = await run.read({ "if-none-match": String(previous.headers.etag) });
  expect(current.statusCode).toBe(200);
  expect(current.headers["x-controlrod-log-total"]).toBe("3");
  expect(current.json().lines[0]).toBe(legacy[0]);
  expect(current.json().lines.at(-1)).toBe("done");
  expect(await run.stored()).not.toContain("YWJjZA==");
});

it("keeps masking subsequent batches after trimming away the opening line", async () => {
  const run = await freshRun();
  await run.feed(["-----BEGIN OPENSSH PRIVATE KEY-----"]);
  for (let i = 0; i < 10; i++) await run.feed(Array(500).fill("YWJjZA=="));
  expect((await run.stored()).join("\n")).not.toContain("BEGIN OPENSSH PRIVATE KEY");
  await expect(h.admin.query(RUN_LOG_CHUNKS_DOWN_SQL)).rejects.toThrow("open masking state");
  await run.feed(["cmVkYWN0", "-----END OPENSSH PRIVATE KEY-----", "done"]);
  const retained = await run.stored();
  expect(retained[0]).toBe(LOG_TRIMMED);
  expect(retained).not.toContain("cmVkYWN0");
  expect(retained.at(-1)).toBe("done");
});

describe("upgrading retained logs from migration 034", () => {
  it("keeps an empty log unconverted until the first nonempty append", async () => {
    const run = await freshRun();
    await h.admin.query(CHAT_PLACE_DOWN_SQL);
    await h.admin.query(RUN_LOG_CHUNKS_DOWN_SQL);
    await migrate(h.admin);
    await expect(migrate(h.admin, MIGRATIONS.slice(0, -1))).rejects.toThrow("refusing startup");
    await run.feed([]);
    expect(await run.stored()).toEqual([]);
    expect((await h.admin.query("select log_state from runs where id = $1", [run.id])).rows[0].log_state).toBeNull();
    await run.feed(["first"]);
    expect(await run.stored()).toEqual(["first"]);
  });

  it("waits for an old writer, rejects stale appends and preserves the exact bounded suffix", async () => {
    const run = await freshRun();
    await h.admin.query(CHAT_PLACE_DOWN_SQL);
    await h.admin.query(RUN_LOG_CHUNKS_DOWN_SQL);
    const count = MAX_RUN_LOG_BYTES / MAX_RUN_LOG_LINE_BYTES;
    const history = Array.from({ length: count }, (_, i) => String(i).padEnd(MAX_RUN_LOG_LINE_BYTES, "x"));
    const append = "update runs set log = log || $2::text[], log_total = log_total + cardinality($2::text[]) where id = $1";
    const writer = new pg.Client({
      connectionString: roleUrl(h.admin.options.connectionString as string, WRITER, TEST_ROLE_SECRETS.writer),
    });
    await writer.connect();
    try {
      expect((await writer.query("select current_user")).rows[0].current_user).toBe(WRITER);
      await writer.query(append, [run.id, history.slice(0, -2)]);
      await writer.query("begin");
      await writer.query(append, [run.id, history.slice(-2, -1)]);
      const upgrade = migrate(h.admin);
      try {
        // Observe the schema lock waiting on this transaction before writing its final line.
        await expect.poll(async () => (await writer.query(
          "select exists(select from pg_locks where relation = 'runs'::regclass and mode = 'AccessExclusiveLock' and not granted) as waiting",
        )).rows[0].waiting, { timeout: 10_000 }).toBe(true);
        await writer.query(append, [run.id, history.slice(-1)]);
        await writer.query("commit");
      } catch (error) {
        await writer.query("rollback");
        throw error;
      } finally {
        await upgrade;
      }
      expect(await run.stored()).toEqual(history);
      const rawEdit = () => writer.query("update runs set log = $2 where id = $1", [run.id, ["replacement"]]);
      const stale = () => writer.query(append, [run.id, ["stale"]]);
      await expect(rawEdit()).rejects.toThrow("Stop old API processes");
      await expect(stale()).rejects.toThrow("Stop old API processes");
      const next = ["after upgrade", "last"];
      await run.feed(next);
      await expect(rawEdit()).rejects.toThrow("Stop old API processes");
      await expect(stale()).rejects.toThrow("Stop old API processes");
      const row = (await writer.query("select log, log_total from runs where id = $1", [run.id])).rows[0];
      expect(row.log[0]).toContain("Upgrade");
      expect(Number(row.log_total)).toBe(count + next.length);
      const chunks = await writer.query(
        "select max(bytes) as largest from run_log_chunks where run_id = $1", [run.id],
      );
      expect(Number(chunks.rows[0].largest)).toBeLessThanOrEqual(MAX_RUN_LOG_LINE_BYTES);
      const expected = [LOG_TRIMMED, ...history.slice(1), ...next];
      expect(await run.stored()).toEqual(expected);
      expect(expected.length).toBeLessThanOrEqual(MAX_RUN_LOG_LINES);
      expect(expected.reduce((n, line) => n + bytes(line), 0)).toBeLessThanOrEqual(MAX_RUN_LOG_BYTES);
      await h.admin.query(CHAT_PLACE_DOWN_SQL);
      await h.admin.query(RUN_LOG_CHUNKS_DOWN_SQL);
      expect((await writer.query("select log from runs where id = $1", [run.id])).rows[0].log).toEqual(expected);
      await migrate(h.admin);
      expect(await run.stored()).toEqual(expected);
    } finally {
      await writer.end();
    }
  }, 60_000);
});

it("orders chunk positions and lines for snapshots and the first 60 terminal lines", async () => {
  const run = await freshRun();
  const prefix = Array.from({ length: 58 }, (_, i) => `history ${i}`);
  await seedLegacy(run.id, prefix);
  expect(await liveRunModel(h.db, run.id)).toBeNull();
  const batch = ["line 59", '{"model":"first"}', '{"model":"outside"}'];
  const tail = Array.from({ length: 130 }, (_, i) => `tail ${i}`);
  await run.feed(batch);
  await run.feed(tail);
  // Put the negative historical positions last in physical order.
  await h.admin.query("update run_log_chunks set lines = lines where run_id = $1 and first_line < 0", [run.id]);
  expect(await run.stored()).toEqual([...prefix, ...batch, ...tail]);
  expect(await liveRunModel(h.db, run.id)).toBe("first");

  const late = await freshRun();
  await late.feed(prefix);
  await late.feed(["x".repeat(MAX_RUN_LOG_LINE_BYTES), "line 60", '{"model":"outside"}']);
  expect(await liveRunModel(h.db, late.id)).toBeNull();
});
