import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { verifyChain } from "../src/events.js";
import { type Harness, claims, daemonHeaders, startHarness, withClaim } from "./harness.js";

/** The egress record on a run's event chain (issue 129): once, author runs only, destinations only. */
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

  it("refuses a record for a checker run", async () => {
    const id = await claimed();
    await h.admin.query("update runs set role = 'pre-check', body = jsonb_set(body, '{role}', '\"pre-check\"') where id = $1", [id]);
    const res = await send(id, record());
    expect(res.statusCode, res.body).toBe(403);
    expect(res.json().code).toBe("egress-not-author");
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
});
