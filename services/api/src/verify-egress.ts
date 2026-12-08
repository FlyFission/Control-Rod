import type { EventRecord } from "./events.js";

/**
 * The offline check of an egress record (event run.egress) in a bundle. The verifier reads only the
 * file, so it cannot load the generated schema (spec/generated/json-schema/RunEgressEvent.json);
 * this is the same shape written by hand, and test/verify-bundle.test.ts fails when the schema gains
 * a field that is not listed here. Any property outside it is a content field and fails the bundle.
 */
type Json = any;

export const EGRESS_FIELDS = ["coverage", "lane", "connections", "not_itemised", "package", "role", "package_lane"] as const;
export const EGRESS_REQUIRED = ["coverage", "lane", "connections", "not_itemised", "package", "role"] as const;
export const CONNECTION_FIELDS = ["host", "port", "decision", "bytes_sent", "bytes_received", "started_at", "end"] as const;

const COVERAGE = ["only-proxy-honouring-programs", "filter-off"];
const LANES = ["public", "internal", "proprietary", "client-confidential", "restricted"];
const DECISIONS = ["allowed", "refused"];
const ENDS = ["completed", "refused", "upstream_failed", "idle_timeout", "filter_stopped", "error"];
const MAX_CONNECTIONS = 1000;
const HOST = /^[a-z0-9._:%-]+(\.\.\.\[truncated\])?$/;

const isObject = (v: unknown): v is Json => v !== null && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown, max: number): boolean => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;

/** The first way a record's data leaves the contract, in plain words, or null. */
export function egressShapeProblem(d: unknown): string | null {
  if (!isObject(d)) return "it is not an object";
  for (const k of Object.keys(d)) if (!(EGRESS_FIELDS as readonly string[]).includes(k)) return `it carries a field "${k.slice(0, 60)}" that the contract does not have`;
  for (const k of EGRESS_REQUIRED) if (!(k in d)) return `it has no "${k}"`;
  if (!COVERAGE.includes(d.coverage)) return "its coverage is not one the contract names";
  if (!LANES.includes(d.lane)) return "its lane is not a data lane";
  if ("package_lane" in d && !LANES.includes(d.package_lane)) return "its package lane is not a data lane";
  if (typeof d.package !== "string") return "its package is not text";
  if (d.role !== "author") return "its role is not author";
  if (!count(d.not_itemised, Number.MAX_SAFE_INTEGER)) return "its not_itemised is not a count";
  if (!Array.isArray(d.connections) || d.connections.length > MAX_CONNECTIONS) return `its connections are not a list of at most ${MAX_CONNECTIONS}`;
  for (const [i, x] of d.connections.entries()) {
    const at = `connection ${i + 1}`;
    if (!isObject(x)) return `${at} is not an object`;
    for (const k of Object.keys(x)) if (!(CONNECTION_FIELDS as readonly string[]).includes(k)) return `${at} carries a field "${k.slice(0, 60)}" that the contract does not have`;
    for (const k of CONNECTION_FIELDS) if (!(k in x)) return `${at} has no "${k}"`;
    if (typeof x.host !== "string" || x.host.length < 1 || x.host.length > 253 || !HOST.test(x.host)) return `${at} has a host that is not a plain host name`;
    if (!count(x.port, 65535)) return `${at} has a port that is not 0 to 65535`;
    if (!DECISIONS.includes(x.decision)) return `${at} has a decision that is neither allowed nor refused`;
    if (!count(x.bytes_sent, Number.MAX_SAFE_INTEGER) || !count(x.bytes_received, Number.MAX_SAFE_INTEGER)) return `${at} has a byte count that is not a count`;
    if (typeof x.started_at !== "string" || Number.isNaN(Date.parse(x.started_at))) return `${at} has a start time that is not a date-time`;
    if (!ENDS.includes(x.end)) return `${at} has an end the contract does not name`;
  }
  return null;
}

const COVERAGE_WORDS: Record<string, string> = {
  "only-proxy-honouring-programs": "covers only programs that honour the proxy settings, so it is not every byte that left the machine",
  "filter-off": "the filter was off, so nothing was watched",
};

/** What the verify summary says of one run's egress record. */
function egressLine(run: string, d: Json): string {
  const allowed = d.connections.filter((c: Json) => c.decision === "allowed").length;
  const refused = d.connections.length - allowed;
  const parts = [`${allowed} allowed`, `${refused} refused`];
  if (d.not_itemised > 0) parts.push(`${d.not_itemised} not itemised`);
  const lane = d.package_lane && d.package_lane !== d.lane ? `lane ${d.lane} (daemon), package lane ${d.package_lane}` : `lane ${d.lane}`;
  return `      Egress of run ${run}: ${parts.join(", ")}; ${lane}; ${COVERAGE_WORDS[d.coverage]}.`;
}

/** Checks the egress records among the given chain entries: the problem, or the summary lines (none when no run has a record). */
export function checkEgress(segment: EventRecord[], seqs: number[]): { problem?: string; lines: string[] } {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const seq of seqs) {
    const e = segment[seq - 1];
    if (!e || e.type !== "run.egress") continue;
    const bad = egressShapeProblem(e.data);
    if (bad) return { problem: `the egress record of run ${e.subject} (entry ${e.seq}) is outside the contract: ${bad}`, lines };
    if (seen.has(e.subject)) return { problem: `run ${e.subject} has more than one egress record`, lines };
    seen.add(e.subject);
    lines.push(egressLine(e.subject, e.data));
  }
  return { lines };
}
