import type { Run, RunEgressEvent } from "../api/types.js";

/** How many hosts a summary names before "and N more hosts". */
export const EGRESS_HOSTS_SHOWN = 8;

export type EgressHost = { host: string; connections: number };

export type EgressSummary =
  | { state: "none" }
  | { state: "filter-off" }
  | {
      state: "watched";
      connected: EgressHost[];
      connectedShown: EgressHost[];
      connectedMore: number;
      /** Allowed by the filter, but the destination could not be reached, so no connection was made. */
      unreachedCount: number;
      refusedCount: number;
      refused: EgressHost[];
      refusedShown: EgressHost[];
      refusedMore: number;
      notItemised: number;
      laneMismatch?: { daemon: string; package: string };
    };

const byHost = (a: EgressHost, b: EgressHost) => (a.host < b.host ? -1 : a.host > b.host ? 1 : 0);

type Connection = RunEgressEvent["connections"][number];

function tally(rec: RunEgressEvent, keep: (c: Connection) => boolean): EgressHost[] {
  const counts = new Map<string, number>();
  for (const c of rec.connections) if (keep(c)) counts.set(c.host, (counts.get(c.host) ?? 0) + 1);
  return [...counts].map(([host, connections]) => ({ host, connections })).sort(byHost);
}

/** The record as facts for the screen: hosts sorted and capped, refusals counted. No record is a normal state. */
export function summarizeEgress(rec: RunEgressEvent | null | undefined): EgressSummary {
  if (!rec) return { state: "none" };
  if (rec.coverage === "filter-off") return { state: "filter-off" };
  // The daemon says `upstream_failed` only when no connection was made (spec/work.tsp), so it is not "connected".
  const connected = tally(rec, (c) => c.decision === "allowed" && c.end !== "upstream_failed");
  const refused = tally(rec, (c) => c.decision === "refused");
  return {
    state: "watched",
    connected,
    connectedShown: connected.slice(0, EGRESS_HOSTS_SHOWN),
    connectedMore: Math.max(0, connected.length - EGRESS_HOSTS_SHOWN),
    unreachedCount: rec.connections.filter((c) => c.decision === "allowed" && c.end === "upstream_failed").length,
    refusedCount: refused.reduce((n, h) => n + h.connections, 0),
    refused,
    refusedShown: refused.slice(0, EGRESS_HOSTS_SHOWN),
    refusedMore: Math.max(0, refused.length - EGRESS_HOSTS_SHOWN),
    notItemised: rec.not_itemised,
    ...(rec.package_lane && rec.package_lane !== rec.lane ? { laneMismatch: { daemon: String(rec.lane), package: String(rec.package_lane) } } : {}),
  };
}

export const EGRESS_NONE = "Not recorded for this run.";
export const EGRESS_PENDING = "Recorded when the run ends.";
export const EGRESS_FILTER_OFF = "The filter was off for this run, so nothing was watched.";
/** Same meaning as the offline verifier's wording (services/api/src/verify-egress.ts). */
export const EGRESS_COVERAGE = "This list covers only programs that honour the proxy settings. It is not everything that left the machine.";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const hostList = (hosts: EgressHost[]) => hosts.map((h) => `${h.host} (${count(h.connections, "connection", "connections")})`).join(", ");

/** The parts of the plain summary, in order. "Connected to" means an allowed connection was made; it does not say data moved. */
export function egressSentences(s: EgressSummary, full = false, finished = true): string[] {
  if (s.state === "none") return [finished ? EGRESS_NONE : EGRESS_PENDING];
  if (s.state === "filter-off") return [EGRESS_FILTER_OFF];
  const out: string[] = [];
  const more = (n: number) => (n > 0 ? ` and ${n} more ${n === 1 ? "host" : "hosts"}` : "");
  out.push(s.connected.length === 0 ? "Connected to: no host." : `Connected to: ${hostList(s.connectedShown)}${more(s.connectedMore)}.`);
  if (s.unreachedCount > 0) out.push(`Allowed but not reached: ${count(s.unreachedCount, "connection", "connections")}.`);
  out.push(`Refused: ${count(s.refusedCount, "connection", "connections")}.`);
  if (full && s.refused.length > 0) out.push(`Refused hosts: ${hostList(s.refusedShown)}${more(s.refusedMore)}.`);
  if (s.notItemised > 0) out.push(`And ${count(s.notItemised, "connection", "connections")} not itemised.`);
  if (full && s.laneMismatch) out.push(`Data lane: the daemon said ${s.laneMismatch.daemon}; the package held ${s.laneMismatch.package}.`);
  out.push(EGRESS_COVERAGE);
  return out;
}

/** The roles whose runs have an egress record: the author's and the checker's (RunEgressEvent.role in the contract). */
export type EgressRole = RunEgressEvent["role"];

export const hasEgressRecord = (run: Run): boolean => run.role === "author" || run.role === "pre-check";

/** How many earlier runs of a role the drawer line reads, after the latest. */
export const EGRESS_EARLIER_RUNS_READ = 3;

/** The latest run of a role, the most recent few before it, and how many older ones are left unread. */
export function selectEgressRuns(runs: Run[], role: EgressRole): { latest: Run | undefined; earlier: Run[]; unread: number } {
  const own = runs.filter((r) => r.role === role).sort((a, b) => Date.parse(b.queued_at) - Date.parse(a.queued_at));
  const earlier = own.slice(1, 1 + EGRESS_EARLIER_RUNS_READ);
  return { latest: own[0], earlier, unread: Math.max(0, own.length - 1 - earlier.length) };
}

/** What the drawer calls a run of each role. */
export const EGRESS_ROLE_WORDS: Record<EgressRole, { latest: string; earlier: string; older: string }> = {
  author: { latest: "Latest author run", earlier: "An earlier author run", older: "older author run" },
  "pre-check": { latest: "Latest check", earlier: "An earlier check", older: "older check" },
};

/** What the earlier runs add to the drawer line: nothing when all were clean or unrecorded. "failed" is a record that could not be read. */
export function earlierClause(earlier: (EgressSummary | "failed")[], unread: number, role: EgressRole): string {
  const words = EGRESS_ROLE_WORDS[role];
  const parts: string[] = [];
  if (earlier.some((e) => e !== "failed" && e.state === "watched" && e.connected.length > 0)) parts.push(`${words.earlier} also connected out.`);
  if (earlier.some((e) => e !== "failed" && e.state === "filter-off")) parts.push(`${words.earlier} ran with the filter off.`);
  if (earlier.some((e) => e === "failed")) parts.push(`${words.earlier}'s record could not be read.`);
  if (unread > 0) parts.push(`${count(unread, `${words.older} was`, `${words.older}s were`)} not read.`);
  if (parts.length > 0) parts.push("The case page lists every run.");
  return parts.join(" ");
}
