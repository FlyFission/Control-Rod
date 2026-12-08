import type { RunEgressEvent } from "../api/types.js";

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
      refusedCount: number;
      refused: EgressHost[];
      refusedShown: EgressHost[];
      refusedMore: number;
      notItemised: number;
      laneMismatch?: { daemon: string; package: string };
    };

const byHost = (a: EgressHost, b: EgressHost) => (a.host < b.host ? -1 : a.host > b.host ? 1 : 0);

function tally(rec: RunEgressEvent, decision: "allowed" | "refused"): EgressHost[] {
  const counts = new Map<string, number>();
  for (const c of rec.connections) if (c.decision === decision) counts.set(c.host, (counts.get(c.host) ?? 0) + 1);
  return [...counts].map(([host, connections]) => ({ host, connections })).sort(byHost);
}

/** The record as facts for the screen: hosts sorted and capped, refusals counted. No record is a normal state. */
export function summarizeEgress(rec: RunEgressEvent | null | undefined): EgressSummary {
  if (!rec) return { state: "none" };
  if (rec.coverage === "filter-off") return { state: "filter-off" };
  const connected = tally(rec, "allowed");
  const refused = tally(rec, "refused");
  return {
    state: "watched",
    connected,
    connectedShown: connected.slice(0, EGRESS_HOSTS_SHOWN),
    connectedMore: Math.max(0, connected.length - EGRESS_HOSTS_SHOWN),
    refusedCount: refused.reduce((n, h) => n + h.connections, 0),
    refused,
    refusedShown: refused.slice(0, EGRESS_HOSTS_SHOWN),
    refusedMore: Math.max(0, refused.length - EGRESS_HOSTS_SHOWN),
    notItemised: rec.not_itemised,
    ...(rec.package_lane && rec.package_lane !== rec.lane ? { laneMismatch: { daemon: String(rec.lane), package: String(rec.package_lane) } } : {}),
  };
}

export const EGRESS_NONE = "Not recorded for this run.";
export const EGRESS_FILTER_OFF = "The filter was off for this run, so nothing was watched.";
/** Same meaning as the offline verifier's wording (services/api/src/verify-egress.ts). */
export const EGRESS_COVERAGE = "This list covers only programs that honour the proxy settings. It is not everything that left the machine.";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const hostList = (hosts: EgressHost[]) => hosts.map((h) => `${h.host} (${count(h.connections, "connection", "connections")})`).join(", ");

/** The parts of the plain summary, in order. "Connected to" means an allowed connection was made; it does not say data moved. */
export function egressSentences(s: EgressSummary, full = false): string[] {
  if (s.state === "none") return [EGRESS_NONE];
  if (s.state === "filter-off") return [EGRESS_FILTER_OFF];
  const out: string[] = [];
  const more = (n: number) => (n > 0 ? ` and ${n} more ${n === 1 ? "host" : "hosts"}` : "");
  out.push(s.connected.length === 0 ? "Connected to: no host." : `Connected to: ${hostList(s.connectedShown)}${more(s.connectedMore)}.`);
  out.push(`Refused: ${count(s.refusedCount, "connection", "connections")}.`);
  if (full && s.refused.length > 0) out.push(`Refused hosts: ${hostList(s.refusedShown)}${more(s.refusedMore)}.`);
  if (s.notItemised > 0) out.push(`And ${count(s.notItemised, "connection", "connections")} not itemised.`);
  if (full && s.laneMismatch) out.push(`Data lane: the daemon said ${s.laneMismatch.daemon}; the package held ${s.laneMismatch.package}.`);
  out.push(EGRESS_COVERAGE);
  return out;
}
