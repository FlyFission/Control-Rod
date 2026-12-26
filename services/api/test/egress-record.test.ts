import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { loadValidator } from "../src/schemas.js";
import { appendEvent, verifyChain } from "../src/events.js";
import { type Harness, claims, daemonHeaders, startHarness, withClaim } from "./harness.js";

/** The egress record on a run's event chain (issue 129): once, author and checker runs only, destinations only. */
let h: Harness;
const example = parse(readFileSync(new URL("../../../spec/examples/work-package.hvac-load-calc.yaml", import.meta.url), "utf8"));
type Json = Record<string, any>;

beforeAll(async () => { h = await startHarness(); }, 120_000);
afterAll(async () => h?.stop());

const post = (url: string, payload: Json, token?: string) => h.app.inject({
  method: "POST", url, headers: daemonHeaders,
  payload: token === undefined ? withClaim(url, payload) : { claim_token: token, ...payload },
});
let n = 0;
async function claimed(): Promise<string> {
  const id = `WP-EGR-${++n}`;
  await h.admin.query("update runs set status = 'stopped' where status in ('queued', 'running')");
  await h.admin.query("insert into packages (id, revision, status, body) values ($1, 0, 'released', $2)",
    [id, { ...example, id, revision: 0, status: "released", data_lane: "internal", design_inputs: [] }]);
  const r = { schema_version: "0.1.0", id: `R-EGR-${n}`, package_id: id, package_revision: 0, role: "author", agent_baseline: "unassigned",
    runtime: { kind: "local", provider: "any", model: "any" }, round: 1, status: "queued", queued_at: new Date().toISOString(), generation: 1 };
  await h.admin.query("insert into runs (id, package_id, package_revision, role, round, status, body) values ($1, $2, 0, 'author', 1, 'queued', $3)", [r.id, id, r]);
  const res = await h.app.inject({ method: "POST", url: "/runner/claim", headers: daemonHeaders, payload: { runtimes: ["fake"] } });
  expect(res.statusCode, res.body).toBe(200);
  claims.set(res.json().run.id, res.json().claim.token);
  return res.json().run.id;
}
const conn = (host: string, extra: Json = {}) => ({ host, port: 443, decision: "allowed", bytes_sent: 120, bytes_received: 4096,
  started_at: new Date().toISOString(), end: "completed", ...extra });
const record = (extra: Json = {}) => ({ coverage: "only-proxy-honouring-programs", lane: "internal",
  connections: [conn("api.example.com"), conn("blocked.example.net", { decision: "refused", bytes_sent: 0, bytes_received: 0, end: "refused" })],
  not_itemised: 0, ...extra });
const send = (runId: string, egress: unknown) => post(`/runner/runs/${runId}/log`, { lines: [], egress });
const stored = async (runId: string) => (await h.admin.query("select body from events where body->>'type' = 'run.egress' and body->>'subject' = $1 order by seq", [runId])).rows.map((r) => r.body);

describe("egress record", () => {
  it("is accepted on the chain, with the run's package and role, and the chain still verifies", async () => {
    const id = await claimed();
    const res = await send(id, record({ not_itemised: 3 }));
    expect(res.statusCode, res.body).toBe(200);
    const [ev] = await stored(id);
    expect(ev.type).toBe("run.egress");
    expect(ev.actor.kind).toBe("agent");
    expect(ev.data).toMatchObject({ role: "author", coverage: "only-proxy-honouring-programs", lane: "internal", not_itemised: 3 });
    expect(ev.data.connections).toHaveLength(2);
    expect(ev.data.connections[1]).toMatchObject({ host: "blocked.example.net", decision: "refused", end: "refused" });
    expect(await verifyChain(h.db)).toMatchObject({ ok: true });
  });

  it("accepts the filter-off coverage with nothing listed", async () => {
    const id = await claimed();
    expect((await send(id, { coverage: "filter-off", lane: "internal", connections: [], not_itemised: 0 })).statusCode).toBe(200);
    expect((await stored(id))[0].data.coverage).toBe("filter-off");
  });

  it("takes an identical resend once and refuses a different second record", async () => {
    const id = await claimed();
    const rec = record();
    expect((await send(id, rec)).statusCode).toBe(200);
    expect((await send(id, rec)).statusCode).toBe(200);
    expect(await stored(id)).toHaveLength(1);
    const other = await send(id, record({ not_itemised: 9 }));
    expect(other.statusCode).toBe(409);
    expect(other.json().code).toBe("egress-already-recorded");
    expect(await stored(id)).toHaveLength(1);
    expect(await verifyChain(h.db)).toMatchObject({ ok: true });
  });

  const as = (id: string, role: string) => h.admin.query("update runs set role = $2::text, body = jsonb_set(body, '{role}', to_jsonb($2::text)) where id = $1", [id, role]);

  it("takes a checker run's record on the chain with its own role, once", async () => {
    const id = await claimed();
    await as(id, "pre-check");
    const rec = record({ lane: "restricted" });
    expect((await send(id, rec)).statusCode).toBe(200);
    expect((await send(id, rec)).statusCode).toBe(200);
    expect((await send(id, record({ not_itemised: 9 }))).json().code).toBe("egress-already-recorded");
    const evs = await stored(id);
    expect(evs).toHaveLength(1);
    expect(evs[0].data).toMatchObject({ role: "pre-check", lane: "restricted", package_lane: "internal" });
    expect(loadValidator().getSchema("RunEgressEvent.json")!(evs[0].data)).toBe(true);
    expect(await verifyChain(h.db)).toMatchObject({ ok: true });
  });

  it("refuses a record for a run that is neither an author nor a checker run", async () => {
    const id = await claimed();
    await as(id, "intake");
    const res = await send(id, record());
    expect(res.statusCode, res.body).toBe(403);
    expect(res.json().code).toBe("egress-role");
    expect(await stored(id)).toHaveLength(0);
  });

  it("refuses a record for a run that is no longer running, and from a daemon that does not hold it", async () => {
    const id = await claimed();
    expect((await post(`/runner/runs/${id}/log`, { lines: [], egress: record() }, "not-the-token")).json().code).toBe("stale-claim");
    await h.admin.query("update runs set status = 'succeeded' where id = $1", [id]);
    const res = await send(id, record());
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("not-running");
    expect(await stored(id)).toHaveLength(0);
  });

  it("refuses content fields anywhere in the record, and every other unknown field", async () => {
    const id = await claimed();
    const cases: [string, Json][] = [
      ["path", record({ connections: [conn("a.example", { path: "/secret/page?q=1" })] })],
      ["headers", record({ connections: [conn("a.example", { headers: { authorization: "x" } })] })],
      ["body", record({ connections: [conn("a.example", { body: "payload" })] })],
      ["url", record({ url: "https://a.example/x" })],
    ];
    for (const [field, rec] of cases) {
      const res = await send(id, rec);
      expect(res.statusCode, field).toBe(400);
      expect(res.json().code, field).toBe("egress-unknown-field");
      expect(res.json().message).toContain(field);
    }
    expect(await stored(id)).toHaveLength(0);
  });

  it("bounds the list at 1,000 connections and the host at 253 bytes", async () => {
    const id = await claimed();
    const many = await send(id, record({ connections: Array.from({ length: 1001 }, () => conn("a.example")) }));
    expect(many.statusCode).toBe(400);
    expect(many.json().code).toBe("egress-too-many-connections");
    const long = await send(id, record({ connections: [conn("h".repeat(254))] }));
    expect(long.json().code).toBe("egress-host-too-long");
    // Bytes, not characters: 127 two-byte characters are 254 bytes.
    expect((await send(id, record({ connections: [conn("é".repeat(127))] }))).json().code).toBe("egress-host-too-long");
    expect(await stored(id)).toHaveLength(0);
    // The limits themselves are accepted.
    const edge = await send(id, record({ connections: Array.from({ length: 1000 }, (_, i) => conn(i === 0 ? "h".repeat(253) : "a.example")) }));
    expect(edge.statusCode, edge.body).toBe(200);
  });

  it("refuses a coverage or lane outside the closed sets, a bad count, and a filter-off record that lists connections", async () => {
    const id = await claimed();
    for (const rec of [record({ coverage: "everything" }), record({ lane: "secret" }), record({ not_itemised: -1 }),
      record({ connections: [conn("a.example", { decision: "maybe" })] }), record({ connections: [conn("a.example", { end: "gave-up" })] }),
      record({ connections: [conn("a.example", { port: 70000 })] })]) {
      const res = await send(id, rec);
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe("invalid");
    }
    const off = await send(id, record({ coverage: "filter-off" }));
    expect(off.json().code).toBe("egress-contradiction");
    expect(await stored(id)).toHaveLength(0);
  });

  it("refuses byte counts and not_itemised above 2^53-1, fractional, or given as a string", async () => {
    const id = await claimed();
    const MAX = 9007199254740991;
    for (const field of ["bytes_sent", "bytes_received"]) {
      for (const bad of [MAX + 2, 1e300, 1.5, "12"]) {
        const res = await send(id, record({ connections: [conn("a.example", { [field]: bad })] }));
        expect(res.statusCode, `${field} ${String(bad)}`).toBe(400);
        // Numbers past 2^53-1 are already turned away by the request reader; the schema is the second wall.
        expect(["invalid", "not-json"]).toContain(res.json().code);
      }
    }
    for (const bad of [MAX + 2, 1e300, 1.5, "3"]) expect(["invalid", "not-json"], String(bad)).toContain((await send(id, record({ not_itemised: bad }))).json().code);
    const check = loadValidator().getSchema("RunEgress.json")!;
    expect(check(record({ not_itemised: MAX + 2 }))).toBe(false);
    expect(check(record({ connections: [conn("a.example", { bytes_sent: 1e300 })] }))).toBe(false);
    expect(check(record({ not_itemised: MAX }))).toBe(true);
    expect(await stored(id)).toHaveLength(0);
    expect((await send(id, record({ not_itemised: MAX, connections: [conn("a.example", { bytes_sent: MAX, bytes_received: MAX })] }))).statusCode).toBe(200);
  });

  it("accepts the hosts the daemon records and refuses control characters, spaces and capitals", async () => {
    const id = await claimed();
    for (const host of ["bad\nhost", "bad\u001b[31mhost", "bad host", "Example.com", "", "a/b", "a\u00e9.example"]) {
      const res = await send(id, record({ connections: [conn(host)] }));
      expect(res.statusCode, JSON.stringify(host)).toBe(400);
      expect(res.json().code).toBe("invalid");
    }
    expect(await stored(id)).toHaveLength(0);
    const good = ["api.example.com", "10.0.0.1", "::1", "2001:db8::1", "fe80::1%25en0", "my_host-1.local", "a".repeat(239) + "...[truncated]"];
    const res = await send(id, record({ connections: good.map((x) => conn(x)) }));
    expect(res.statusCode, res.body).toBe(200);
  });

  it("adds the package's lane from its own record, refuses one sent by the daemon, and keeps both on a mismatch", async () => {
    const id = await claimed();
    const sent = await send(id, record({ package_lane: "public" }));
    expect(sent.json().code).toBe("egress-unknown-field");
    expect(sent.json().message).toContain("package_lane");
    // The daemon says restricted; the package record says internal. Both are stored.
    expect((await send(id, record({ lane: "restricted" }))).statusCode).toBe(200);
    const [ev] = await stored(id);
    expect(ev.data).toMatchObject({ lane: "restricted", package_lane: "internal" });
  });

  it("refuses a record that contradicts itself about decision and end", async () => {
    const id = await claimed();
    const refusedButCompleted = await send(id, record({ connections: [conn("a.example", { decision: "refused", end: "completed" })] }));
    expect(refusedButCompleted.json().code).toBe("egress-contradiction");
    const allowedButRefused = await send(id, record({ connections: [conn("a.example", { decision: "allowed", end: "refused" })] }));
    expect(allowedButRefused.json().code).toBe("egress-contradiction");
    expect(await stored(id)).toHaveLength(0);
  });

  it("refuses an egress value that is null, a list or a string", async () => {
    const id = await claimed();
    for (const bad of [null, [], [record()], "none", 7]) {
      const res = await send(id, bad);
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
      expect(res.json().code).toBe("invalid");
    }
    expect(await stored(id)).toHaveLength(0);
  });

  it("takes a resend with its keys in another order as the same record", async () => {
    const id = await claimed();
    const rec = record();
    expect((await send(id, rec)).statusCode).toBe(200);
    const reordered = { not_itemised: rec.not_itemised, connections: rec.connections.map((c) => Object.fromEntries(Object.entries(c).reverse())), lane: rec.lane, coverage: rec.coverage };
    expect((await send(id, reordered)).statusCode).toBe(200);
    expect(await stored(id)).toHaveLength(1);
    // A package lane edited since does not make the same record a different one.
    await h.admin.query("update packages set body = jsonb_set(body, '{data_lane}', '\"public\"') where id = (select package_id from runs where id = $1)", [id]);
    expect((await send(id, rec)).statusCode).toBe(200);
    expect(await stored(id)).toHaveLength(1);
  });

  it("refuses another run's valid claim token, a queued run and a lost run", async () => {
    const a = await claimed();
    const tokenA = claims.get(a)!;
    const b = await claimed();
    expect((await post(`/runner/runs/${b}/log`, { lines: [], egress: record() }, tokenA)).json().code).toBe("stale-claim");
    await h.admin.query("update runs set status = 'queued' where id = $1", [b]);
    expect((await send(b, record())).json().code).toBe("not-running");
    await h.admin.query("update runs set status = 'lost' where id = $1", [b]);
    const lost = await send(b, record());
    expect(lost.statusCode).toBe(409);
    expect(lost.json().code).toBe("not-running");
    expect(await stored(b)).toHaveLength(0);
  });

  it("is found in the chain bundle of its package and passes the offline check, as stored by the real post", async () => {
    const id = await claimed();
    expect((await send(id, record({ not_itemised: 1 }))).statusCode).toBe(200);
    const [ev] = await stored(id);
    const pkgId = ev.data.package;
    // The package's own entry and the run's announcement, as the chain keeps them.
    const c = await h.admin.connect();
    try {
      await c.query("begin");
      await appendEvent(c, "package.noted", pkgId, { kind: "system", id: "test" }, { note: "for the proof" });
      await c.query("commit");
    } finally {
      c.release();
    }
    const segment = (await h.admin.query("select body from events order by seq")).rows.map((r) => r.body);
    const bundle = { package_id: pkgId, segment, seal: null, head: { seq: segment.at(-1).seq, digest: segment.at(-1).digest.value }, witnessed: false, statement: "Local chain, not witnessed" };
    const { verifyBundleText } = await import("../src/verify-bundle.js");
    const r = await verifyBundleText(JSON.stringify(bundle));
    expect(r.code, r.lines.join("\n")).toBe(0);
    expect(r.lines.join("\n")).toContain(`Egress of run "${id}": 1 allowed, 1 refused, 1 not itemised; lane internal`);
  });
});
