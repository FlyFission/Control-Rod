import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client.js";
import type { Run } from "../api/types.js";
import { egressSentences, summarizeEgress } from "../lib/egress.js";

/** One quiet line on where an author run's agent connected. Only author runs can have a record. */
export function EgressNote({ packageId, run, full = false }: { packageId: string; run: Run; full?: boolean }) {
  const q = useQuery({
    // The status is part of the key, so a run that finishes is read once more.
    queryKey: ["run-egress", packageId, run.id, run.status],
    queryFn: () => api.runEgress(packageId, run.id),
    enabled: run.role === "author",
  });
  if (run.role !== "author" || !q.data) return null;
  const text = egressSentences(summarizeEgress(q.data.recorded ? q.data.egress : null), full).join(" ");
  return (
    <p className="small muted egress-note" aria-label="Where the agent connected">
      {text}
    </p>
  );
}
