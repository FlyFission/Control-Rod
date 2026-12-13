import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../api/client.js";
import type { Run } from "../../api/types.js";
import { DiffView } from "../../components/DiffView.js";

/**
 * What a running author has changed so far (issue #382), read from the card's own folder: one line
 * with the counts, and the diff on a press. It is read again when the run's action line changes,
 * and every 10 seconds besides (an author can keep editing one file under the same line), only
 * while the drawer is open and the page is in view. A card with no folder of its own shows nothing.
 */
const REFRESH_MS = 10_000;

export function LiveChanges({ packageId, run }: { packageId: string; run: Run }) {
  const [open, setOpen] = useState(false);
  const label = run.label ?? "";
  const counts = useQuery({
    queryKey: ["folder-diff", packageId, run.id, label],
    queryFn: () => api.folderDiff(packageId),
    retry: false,
    staleTime: 2_000,
    refetchInterval: REFRESH_MS,
    placeholderData: keepPreviousData,
  });
  const full = useQuery({
    queryKey: ["folder-diff-full", packageId, run.id, label],
    queryFn: () => api.folderDiff(packageId, true),
    enabled: open,
    retry: false,
    refetchInterval: REFRESH_MS,
    placeholderData: keepPreviousData,
  });
  const d = counts.data;
  // An answer about an earlier run, or no change yet, says nothing worth a line.
  if (!d || d.run_id !== run.id || d.files.length === 0) return null;
  const n = d.files.length;
  return (
    <div className="bd-live-changes">
      <p className="small">
        Changes so far: {n} {n === 1 ? "file" : "files"}, <span className="mono">+{d.added} −{d.removed}</span>{" "}
        <button type="button" className="bd-link small" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? "Hide the changes" : "See the changes"}
        </button>
      </p>
      {open &&
        (full.data?.text !== undefined && full.data.run_id === run.id ? (
          <>
            {full.data.cut && <p className="small muted">The changes are long, so only the first part is shown.</p>}
            <DiffView text={full.data.text} />
          </>
        ) : full.isError ? (
          <p className="small muted" role="status">The changes could not be read right now.</p>
        ) : (
          <p className="small muted" role="status">Reading the changes…</p>
        ))}
    </div>
  );
}
