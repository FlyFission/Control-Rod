import { isDeepStrictEqual } from "node:util";
import type { Ajv2020 } from "ajv/dist/2020.js";
import type { Tx } from "./db/index.js";
import { appendEvent } from "./events.js";
import { Refusal } from "./refusal.js";

/** The most connections one record lists: the daemon's own cap. Past it the daemon only counts. */
export const MAX_EGRESS_CONNECTIONS = 1000;

/** The longest host a record carries, in bytes: the longest legal DNS name. The daemon cuts longer ones. */
export const MAX_EGRESS_HOST_BYTES = 253;

type Json = any;

/**
 * Puts what an author run's agent connected to on the run's event chain (event run.egress), once.
 * Called under the run's row lock, from the log post of the daemon that holds the claim. Only
 * destinations, counts and times are accepted: the contract (RunEgress) has no field for a path,
 * query, header or body, and a field outside it is refused.
 */
export async function recordEgress(
  c: Tx,
  ajv: Ajv2020,
  row: { id: string; role: string; package_id: string; body: Json },
  raw: unknown,
): Promise<void> {
  if (row.role !== "author") {
    throw new Refusal(403, "egress-not-author", "Only an author run's connections are recorded; this run is not an author run");
  }
  const rec = raw as Json;
  if (rec === null || typeof rec !== "object" || Array.isArray(rec)) throw new Refusal(400, "invalid", "egress must be an object");
  // Size limits first, with their own reasons, before the contract check says only "too long".
  if (Array.isArray(rec.connections)) {
    if (rec.connections.length > MAX_EGRESS_CONNECTIONS) {
      throw new Refusal(400, "egress-too-many-connections", `An egress record lists at most ${MAX_EGRESS_CONNECTIONS} connections; count the rest in not_itemised`);
    }
    for (const x of rec.connections) {
      if (typeof x?.host === "string" && Buffer.byteLength(x.host) > MAX_EGRESS_HOST_BYTES) {
        throw new Refusal(400, "egress-host-too-long", `A host in an egress record is at most ${MAX_EGRESS_HOST_BYTES} bytes; cut longer ones`);
      }
    }
  }
  const check = ajv.getSchema("RunEgress.json");
  if (!check) throw new Error("schema RunEgress.json not loaded");
  if (!check(rec)) {
    const unknown = check.errors?.find((e) => e.keyword === "unevaluatedProperties");
    if (unknown) {
      const name = String((unknown.params as { unevaluatedProperty?: string }).unevaluatedProperty ?? "");
      throw new Refusal(400, "egress-unknown-field", `An egress record has no field "${name.slice(0, 60)}"; it carries destinations, counts and times only`);
    }
    const first = check.errors?.[0];
    throw new Refusal(400, "invalid", `RunEgress.json: ${first?.instancePath ?? ""} ${first?.message ?? "invalid"}`);
  }
  if (rec.coverage === "filter-off" && (rec.connections.length > 0 || rec.not_itemised > 0)) {
    throw new Refusal(400, "egress-contradiction", "A record that says the filter was off cannot list connections");
  }
  const data = {
    package: row.package_id,
    role: row.role,
    coverage: rec.coverage,
    lane: rec.lane,
    connections: rec.connections,
    not_itemised: rec.not_itemised,
  };
  const earlier = await c.query<{ data: Json }>(
    "select body->'data' as data from events where body->>'subject' = $1 and body->>'type' = 'run.egress' order by seq limit 1", [row.id]);
  if (earlier.rows[0]) {
    // A resend after a lost answer is the same record; anything else is a second record.
    if (isDeepStrictEqual(earlier.rows[0].data, data)) return;
    throw new Refusal(409, "egress-already-recorded", "This run already has an egress record, and this one differs from it");
  }
  await appendEvent(c, "run.egress", row.id, { kind: "agent", id: row.body.agent_baseline }, data);
}
