import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client.js";
import type { PackageView } from "../api/types.js";
import { httpsHref } from "../lib/links.js";

/** The pull request in words, from what GitHub last said; as before when it has not been read. */
function openedWords(w: NonNullable<PackageView["pull_request"]>["watch"]): string {
  if (!w) return "Draft pull request opened";
  const at = new Date(w.read_at);
  const when = Number.isNaN(at.getTime()) ? "" : ` (checked ${at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`;
  if (w.state === "merged") return `Pull request merged${when}`;
  if (w.state === "closed") return `Pull request closed without merging${when}`;
  if (w.conflicts) return `Pull request open, it conflicts with work merged since${when}`;
  if (w.checks === "failing") return `Pull request open, checks failing${w.failing_checks?.length ? ` (${w.failing_checks.join(", ")})` : ""}${when}`;
  if (w.changes_requested) return `Pull request open, a reviewer asked for changes${when}`;
  if (w.checks === "pending") return `Pull request open, checks running${when}`;
  if (w.checks === "passing") return `Pull request open, checks passing${when}`;
  return `Pull request open${when}`;
}

/** What each follow-up fixes, in the person's words. */
const FIXES = {
  checks: { start: (id: string) => api.fixChecks(id), label: "Fix the failing checks", done: "A card to fix the checks is on the board." },
  review: { start: (id: string) => api.fixReview(id), label: "Fix from review comments", done: "A card to answer the review is on the board." },
  redo: { start: (id: string) => api.redo(id), label: "Redo on the latest code", done: "A card to redo this is on the board. It opens its own pull request; close this one when that is ready." },
} as const;

/**
 * One press: a follow-up card that fixes the failing checks, or answers the review, on this pull
 * request's own branch, or redoes a conflicting one on the latest code. It goes through the board like any card; nothing is pushed until it is
 * accepted (change record check-fixup).
 */
function FixButton({ packageId, kind }: { packageId: string; kind: keyof typeof FIXES }) {
  const qc = useQueryClient();
  const f = FIXES[kind];
  const fix = useMutation({
    mutationFn: () => f.start(packageId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["captures"] });
      void qc.invalidateQueries({ queryKey: ["packages"] });
    },
  });
  if (fix.isSuccess) return <span className="pr-fix small">{f.done}</span>;
  return (
    <span className="pr-fix">
      <button type="button" className="btn small" disabled={fix.isPending} onClick={() => fix.mutate()}>
        {fix.isPending ? "Starting the fix…" : f.label}
      </button>
      {fix.isError && <span className="small error"> {fix.error instanceof Error ? fix.error.message : "The fix did not start."}</span>}
    </span>
  );
}

/** One press: the landed work is taken back out of the person's branch with a new commit. */
function UndoButton({ packageId }: { packageId: string }) {
  const qc = useQueryClient();
  const undo = useMutation({
    mutationFn: () => api.undoLanding(packageId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["packages"] }),
  });
  return (
    <span className="pr-fix">
      <button type="button" className="btn small" disabled={undo.isPending || undo.isSuccess} onClick={() => undo.mutate()}>
        {undo.isPending ? "Undoing…" : "Undo"}
      </button>
      {undo.isError && <span className="small error"> {undo.error instanceof Error ? undo.error.message : "Nothing was undone."}</span>}
    </span>
  );
}

/** One line on where accepted work went: the draft pull request, or why there is none. With the card's id, a failing pull request offers a fix. */
export function PullRequestLine({ pr, packageId }: { pr: PackageView["pull_request"]; packageId?: string }) {
  if (!pr) return null;
  if (pr.state === "opened" && pr.url) {
    // Only an https address is a link; anything else is shown as text.
    const href = httpsHref(pr.url);
    const text = pr.url.replace(/^https:\/\/github\.com\//, "");
    return (
      <p className="pr-line small" role="status">
        {openedWords(pr.watch)}:{" "}
        {href ? (
          <a href={href} target="_blank" rel="noreferrer">
            {text}
          </a>
        ) : (
          <span>{text}</span>
        )}
        {packageId && pr.watch?.state === "open" && pr.watch.conflicts && (
          <>
            {" "}
            <FixButton packageId={packageId} kind="redo" />
          </>
        )}
        {packageId && pr.watch?.state === "open" && !pr.watch.conflicts && pr.watch.checks === "failing" && (
          <>
            {" "}
            <FixButton packageId={packageId} kind="checks" />
          </>
        )}
        {packageId && pr.watch?.state === "open" && !pr.watch.conflicts && pr.watch.checks !== "failing" && pr.watch.changes_requested && (
          <>
            {" "}
            <FixButton packageId={packageId} kind="review" />
          </>
        )}
      </p>
    );
  }
  if (pr.state === "opening") return <p className="pr-line small muted" role="status">Opening a draft pull request from {pr.branch}…</p>;
  if (pr.state === "no-changes") return <p className="pr-line small muted" role="status">No pull request: the work changed no files in the repository.</p>;
  if (pr.state === "landed") {
    const where = pr.branch ? `Committed to ${pr.branch}` : "Applied to your folder";
    if (pr.undone) return <p className="pr-line small muted" role="status">Undone: taken back out of {pr.branch ?? "your folder"}.</p>;
    return (
      <p className="pr-line small" role="status">
        {pr.merged ? `${where}, merged with changes made since the card started.` : `${where}.`}
        {packageId && (
          <>
            {" "}
            <UndoButton packageId={packageId} />
          </>
        )}
      </p>
    );
  }
  if (pr.state === "held") return <p className="pr-line small error" role="status">Not applied to your repository. {pr.detail}</p>;
  return (
    <p className="pr-line small error" role="status">
      The pull request was not opened. {pr.detail}
    </p>
  );
}
