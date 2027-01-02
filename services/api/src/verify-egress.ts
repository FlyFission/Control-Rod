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
const ROLES = ["author", "pre-check"];
const DECISIONS = ["allowed", "refused"];
const ENDS = ["completed", "refused", "upstream_failed", "idle_timeout", "filter_stopped", "error"];
const MAX_CONNECTIONS = 1000;
const HOST = /^[a-z0-9._:%-]+(\.\.\.\[truncated\])?$/;

/** Text from the bundle, made safe to print: printable ASCII only, cut short, in quotes. */
export function safe(v: unknown): string {
  const t = String(v).replace(/[^\x20-\x7e]/g, "?");
  return JSON.stringify(t.length > 60 ? `${t.slice(0, 60)}...` : t);
}

const DATE_TIME = /^(\d\d\d\d)-(0[1-9]|1[0-2])-(\d\d)[t\s](?:(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d|23:59:60)(?:\.\d+)?(?:z|[+-][01]\d(?::?[0-5]\d)?|[+-]2[0-3](?::?[0-5]\d)?)$/i;
/** RFC 3339 date-time, as the contract's format says (the same acceptance as the API's validator). */
function dateTime(v: unknown): boolean {
  if (typeof v !== "string") return false;
  const m = DATE_TIME.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const days = [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1]!;
  return d >= 1 && d <= days;
}

const isObject = (v: unknown): v is Json => v !== null && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown, max: number): boolean => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;

/** The first way a record's data leaves the contract, in plain words, or null. */
export function egressShapeProblem(d: unknown): string | null {
  if (!isObject(d)) return "it is not an object";
  for (const k of Object.keys(d)) if (!(EGRESS_FIELDS as readonly string[]).includes(k)) return `it carries a field ${safe(k)} that the contract does not have`;
  for (const k of EGRESS_REQUIRED) if (!(k in d)) return `it has no "${k}"`;
  if (!COVERAGE.includes(d.coverage)) return "its coverage is not one the contract names";
  if (!LANES.includes(d.lane)) return "its lane is not a data lane";
  if ("package_lane" in d && !LANES.includes(d.package_lane)) return "its package lane is not a data lane";
  if (typeof d.package !== "string") return "its package is not text";
  if (!ROLES.includes(d.role)) return "its role is neither author nor pre-check";
  if (!count(d.not_itemised, Number.MAX_SAFE_INTEGER)) return "its not_itemised is not a count";
  if (!Array.isArray(d.connections) || d.connections.length > MAX_CONNECTIONS) return `its connections are not a list of at most ${MAX_CONNECTIONS}`;
  for (const [i, x] of d.connections.entries()) {
    const at = `connection ${i + 1}`;
    if (!isObject(x)) return `${at} is not an object`;
    for (const k of Object.keys(x)) if (!(CONNECTION_FIELDS as readonly string[]).includes(k)) return `${at} carries a field ${safe(k)} that the contract does not have`;
    for (const k of CONNECTION_FIELDS) if (!(k in x)) return `${at} has no "${k}"`;
    if (typeof x.host !== "string" || x.host.length < 1 || x.host.length > 253 || !HOST.test(x.host)) return `${at} has a host that is not a plain host name`;
    if (!count(x.port, 65535)) return `${at} has a port that is not 0 to 65535`;
    if (!DECISIONS.includes(x.decision)) return `${at} has a decision that is neither allowed nor refused`;
    if (!count(x.bytes_sent, Number.MAX_SAFE_INTEGER) || !count(x.bytes_received, Number.MAX_SAFE_INTEGER)) return `${at} has a byte count that is not a count`;
    if (!dateTime(x.started_at)) return `${at} has a start time that is not a date-time`;
    if (!ENDS.includes(x.end)) return `${at} has an end the contract does not name`;
    // The API's own cross-check: the filter's refusals end "refused", and nothing else does.
    if ((x.decision === "refused") !== (x.end === "refused")) return `${at} is ${x.decision} but ends ${x.end}; a refused connection ends refused and an allowed one never does`;
  }
  if (d.coverage === "filter-off" && (d.connections.length > 0 || d.not_itemised > 0)) return "it says the filter was off but lists or counts connections";
  return null;
}

const COVERED = "covers only programs that honour the proxy settings, so it is not every byte that left the machine";
/** Ends every line about a run nothing was recorded for: an absence is never evidence. */
const NOT_NOTHING = "This does not show that nothing left the machine.";
const runWords = (role: unknown): string => (role === "pre-check" ? "checker run" : "run");

/** What the verify summary says of one run's egress record. */
function egressLine(run: string, d: Json): string {
  const lane = d.package_lane && d.package_lane !== d.lane ? `lane ${d.lane} (daemon), package lane ${d.package_lane}` : `lane ${d.lane}`;
  const head = `      Egress of ${runWords(d.role)} ${run}:`;
  // No counts here: "0 allowed, 0 refused" would read as a run that was watched and reached nothing.
  if (d.coverage === "filter-off") return `${head} not recorded, because the filter was off and nothing was watched; ${lane}. ${NOT_NOTHING}`;
  const allowed = d.connections.filter((c: Json) => c.decision === "allowed").length;
  const refused = d.connections.length - allowed;
  const parts = [`${allowed} allowed`, `${refused} refused`];
  if (d.not_itemised > 0) parts.push(`${d.not_itemised} not itemised`);
  return `${head} ${parts.join(", ")}; ${lane}; ${COVERED}.`;
}

/** The events that end a run. Without one the file does not show that the run is over. */
const RUN_ENDS = ["run.succeeded", "run.failed", "run.stopped", "run.lost"];

/** One line for each run that has an entry among seqs, started, and has no record there. A run that was never started reached nothing and gets none. */
function unrecordedLines(segment: EventRecord[], seqs: number[], seen: ReadonlySet<string>): string[] {
  const started = new Map<string, unknown>();
  const ended = new Set<string>();
  const recordAt = new Map<string, number>();
  for (const e of segment) {
    if (typeof e.subject !== "string") continue;
    if (e.type === "run.started") started.set(e.subject, (e.data as Json)?.role);
    else if (RUN_ENDS.includes(e.type)) ended.add(e.subject);
    else if (e.type === "run.egress" && !recordAt.has(e.subject)) recordAt.set(e.subject, e.seq);
  }
  const lines: string[] = [];
  const told = new Set(seen);
  for (const seq of seqs) {
    const run = segment[seq - 1]?.subject;
    if (typeof run !== "string" || !started.has(run) || told.has(run)) continue;
    told.add(run);
    const role = started.get(run);
    const head = `      Egress of ${runWords(role)} ${safe(run)}:`;
    const at = recordAt.get(run);
    if (at !== undefined) lines.push(`${head} its record is entry ${at}, outside this window.`);
    else if (!ROLES.includes(role as string)) lines.push(`${head} not recorded, because only author and checker runs have a record. ${NOT_NOTHING}`);
    else if (!ended.has(run)) lines.push(`${head} not recorded, and this file does not show the run ending. ${NOT_NOTHING}`);
    else lines.push(`${head} not recorded, and the chain does not say why. ${NOT_NOTHING}`);
  }
  return lines;
}

/** Checks the egress records among the given chain entries: the problem, or the summary lines, one for each run that started. A run with no record is said to have none; that is not a problem with the file. */
export function checkEgress(segment: EventRecord[], seqs: number[]): { problem?: string; lines: string[] } {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const seq of seqs) {
    const e = segment[seq - 1];
    if (!e || e.type !== "run.egress") continue;
    if (typeof e.subject !== "string" || !e.subject) return { problem: `the egress record at entry ${e.seq} names no run`, lines };
    const bad = egressShapeProblem(e.data);
    if (bad) return { problem: `the egress record of run ${safe(e.subject)} (entry ${e.seq}) is outside the contract: ${bad}`, lines };
    if (seen.has(e.subject)) return { problem: `run ${safe(e.subject)} has more than one egress record`, lines };
    seen.add(e.subject);
    lines.push(egressLine(safe(e.subject), e.data));
  }
  return { lines: [...lines, ...unrecordedLines(segment, seqs, seen)] };
}
