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
  if (w.conflicts) return `Pull request open, conflicting with its base; nothing merges on its own, resolve the branch yourself${when}`;
  if (w.checks === "failing") return `Pull request open, checks failing${w.failing_checks?.length ? ` (${w.failing_checks.join(", ")})` : ""}${when}`;
  if (w.checks === "pending") return `Pull request open, checks running${when}`;
  if (w.checks === "passing") return `Pull request open, checks passing${when}`;
  return `Pull request open${when}`;
}

/**
 * One press: a follow-up card that makes the failing checks pass on this pull request's own branch.
 * It goes through the board like any card; nothing is pushed until it is accepted (change record check-fixup).
 */
function FixChecksButton({ packageId }: { packageId: string }) {
  const qc = useQueryClient();
  const fix = useMutation({
    mutationFn: () => api.fixChecks(packageId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["captures"] });
      void qc.invalidateQueries({ queryKey: ["packages"] });
    },
  });
  if (fix.isSuccess) return <span className="pr-fix small">A card to fix the checks is on the board.</span>;
  return (
    <span className="pr-fix">
      <button type="button" className="btn small" disabled={fix.isPending} onClick={() => fix.mutate()}>
        {fix.isPending ? "Starting the fix…" : "Fix the failing checks"}
      </button>
      {fix.isError && <span className="small error"> {fix.error instanceof Error ? fix.error.message : "The fix did not start."}</span>}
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
        {packageId && pr.watch?.state === "open" && pr.watch.checks === "failing" && !pr.watch.conflicts && (
          <>
            {" "}
            <FixChecksButton packageId={packageId} />
          </>
        )}
      </p>
    );
  }
  if (pr.state === "opening") return <p className="pr-line small muted" role="status">Opening a draft pull request from {pr.branch}…</p>;
  if (pr.state === "no-changes") return <p className="pr-line small muted" role="status">No pull request: the work changed no files in the repository.</p>;
  return (
    <p className="pr-line small error" role="status">
      The pull request was not opened. {pr.detail}
    </p>
  );
}
