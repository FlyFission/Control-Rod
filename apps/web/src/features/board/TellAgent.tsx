import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, explain } from "../../api/client.js";
import type { Run } from "../../api/types.js";
import { useDraft } from "../../lib/drafts.js";

/** The longest note the server takes (work.ts FOLLOW_UP_MAX). */
const MAX = 4000;

/**
 * One box under a running author (issue #383): what the person types goes to the agent. A run takes
 * one prompt, so sending stops it and starts the next run with the note and the work so far. Folded
 * behind one link until wanted, so a card that needs nothing says nothing extra.
 */
export function TellAgent({ packageId, run }: { packageId: string; run: Run }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  // Kept by card, not by run, so a note typed as one run ends is there for the next.
  const [text, setText] = useDraft(`tell:${packageId}`);
  const send = useMutation({
    mutationFn: () => api.followUp(packageId, run.id, text.trim()),
    onSuccess: () => {
      setText("");
      setOpen(false);
      void qc.invalidateQueries({ queryKey: ["package", packageId] });
      for (const key of ["packages", "office", "active-runs"]) void qc.invalidateQueries({ queryKey: [key] });
    },
  });
  if (send.isSuccess && !open)
    return (
      <p className="small muted" role="status">
        {send.data.restarts ? "Sent. The agent stops and starts again with your note and its work so far." : "Sent. The agent reads your note when it starts."}{" "}
        <button type="button" className="bd-link small" onClick={() => { send.reset(); setOpen(true); }}>
          Add another note
        </button>
      </p>
    );
  if (!open)
    return (
      <p className="small">
        <button type="button" className="bd-link small" onClick={() => setOpen(true)}>
          {text.trim() ? "Finish your note to the agent" : "Tell the agent something"}
        </button>
      </p>
    );
  return (
    <form
      className="bd-tell"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) send.mutate();
      }}
    >
      <label className="small" htmlFor={`tell-${run.id}`}>
        Tell the agent something
      </label>
      <textarea id={`tell-${run.id}`} rows={3} maxLength={MAX} value={text} onChange={(e) => setText(e.target.value)} aria-describedby={`tell-why-${run.id}`} />
      <p className="small muted" id={`tell-why-${run.id}`}>
        {run.status === "running" ? "Sending stops this run and starts the next one with your note and the work so far." : "The agent reads your note when it starts."}
      </p>
      {send.error && (
        <p className="error small" role="alert">
          {explain(send.error, "The note was not sent.")}
        </p>
      )}
      <div className="bd-tell-actions">
        <button type="submit" className="btn small primary" disabled={!text.trim() || send.isPending}>
          Send
        </button>
        <button type="button" className="btn small" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
