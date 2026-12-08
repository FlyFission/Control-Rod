import { useQueries, useQuery } from "@tanstack/react-query";
import { api } from "../api/client.js";
import type { Run } from "../api/types.js";
import { earlierClause, egressSentences, selectEgressRuns, summarizeEgress } from "../lib/egress.js";

export const EGRESS_UNREADABLE = "Could not read this run's record.";

// The status is part of the key: the daemon writes the record just before a run completes, so a
// result read while the run was going is read again once its status changes.
const egressQuery = (packageId: string, run: Run) => ({
  queryKey: ["run-egress", packageId, run.id, run.status],
  queryFn: () => api.runEgress(packageId, run.id),
});

/** One quiet line on where an author run's agent connected. Only author runs can have a record. */
export function EgressNote({ packageId, run, full = false }: { packageId: string; run: Run; full?: boolean }) {
  const q = useQuery({ ...egressQuery(packageId, run), enabled: run.role === "author" });
  if (run.role !== "author") return null;
  if (q.isError) return <p className="small muted egress-note">{EGRESS_UNREADABLE}</p>;
  if (!q.data) return null;
  // The record is written just before the completion, so a run still going has none yet.
  const finished = run.status !== "queued" && run.status !== "running";
  return <p className="small muted egress-note">{egressSentences(summarizeEgress(q.data.recorded ? q.data.egress : null), full, finished).join(" ")}</p>;
}

/** The drawer's one line: the latest author run, then a clause on the few runs before it. */
export function PackageEgressLine({ packageId, runs }: { packageId: string; runs: Run[] }) {
  const { latest, earlier, unread } = selectEgressRuns(runs);
  const results = useQueries({ queries: earlier.map((r) => egressQuery(packageId, r)) });
  if (!latest) return null;
  const settled = results.every((r) => r.data || r.isError);
  const clause = settled
    ? earlierClause(results.map((r) => (r.data ? summarizeEgress(r.data.recorded ? r.data.egress : null) : "failed")), unread)
    : "";
  return (
    <>
      <p className="small muted egress-note">Latest author run, round {latest.round}:</p>
      <EgressNote packageId={packageId} run={latest} />
      {clause && <p className="small muted egress-note">{clause}</p>}
    </>
  );
}
