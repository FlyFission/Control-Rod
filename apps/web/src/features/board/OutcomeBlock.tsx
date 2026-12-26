import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { PackageView } from "../../api/types.js";
import { api } from "../../api/client.js";
import { PullRequestLine } from "../../components/PullRequestLine.js";
import { usePanelScreen } from "../../components/PanelScreen.js";
import { baseName } from "../../lib/format.js";
import { decidedLine, decisionNote, finishingDecision, isFinished, pickReport, pullRequestWords, workPlace } from "../../lib/cardOutcome.js";
import { MarkdownView } from "../../components/viewers/MarkdownView.js";
import { fileScreen } from "./DrawerOutputs.js";
import { usePracticeProjectIds } from "../../lib/practice.js";
import "./card-outcome.css";

function CopyButton({ value, what }: { value: string; what: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn ghost small"
      aria-label={`Copy ${what}`}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => setDone(true), () => setDone(false));
      }}
    >
      {done ? "Copied" : "Copy"}
    </button>
  );
}

/** Whether the work is done with its folder: closed, or accepted with its pull request merged, closed or not needed. */
export function folderRemovable(view: Pick<PackageView, "package" | "pull_request" | "worktree_removed_at">): boolean {
  if (view.worktree_removed_at) return false;
  if (view.package.status === "closed") return true;
  if (view.package.status !== "accepted") return false;
  const pr = view.pull_request;
  return pr?.state === "no-changes" || pr?.state === "landed" || (pr?.state === "opened" && (pr.watch?.state === "merged" || pr.watch?.state === "closed"));
}

/** One press: save the folder's files as a checkpoint, then remove the worktree. The branch stays. */
function RemoveFolderButton({ packageId }: { packageId: string }) {
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.removeFolder(packageId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["package", packageId] }),
  });
  if (remove.isSuccess) return <span className="small">Folder removed. Its files are saved in the repository, and the branch stays.</span>;
  return (
    <span>
      <button type="button" className="btn ghost small" disabled={remove.isPending} onClick={() => remove.mutate()}>
        {remove.isPending ? "Removing…" : "Remove folder"}
      </button>
      {remove.isError && <span className="small error"> {remove.error instanceof Error ? remove.error.message : "The folder was kept."}</span>}
    </span>
  );
}

/** What happened to a finished card: what was decided, the result, the pull request, where the work is. */
export function OutcomeBlock({ view }: { view: PackageView }) {
  const openScreen = usePanelScreen();
  const practiceIds = usePracticeProjectIds();
  const pkg = view.package;
  if (!isFinished(pkg)) return null;
  const decision = finishingDecision(view);
  const line = decidedLine(view);
  const note = decisionNote(decision);
  const accepted = pkg.status === "accepted";
  const report = pickReport(view.outputs ?? []);
  const pr = view.pull_request;
  const words = accepted ? pullRequestWords(pr, report !== undefined) : undefined;
  const place = workPlace(view);
  // An accepted practice card is the end of the practice run, so the one next step is real work.
  const practiceDone = accepted && practiceIds.has(pkg.project);
  const reportClass = practiceDone ? "btn" : "btn primary";
  return (
    <section className="co-section" aria-labelledby="co-outcome-h">
      <h3 id="co-outcome-h" className="co-h muted">
        Outcome
      </h3>
      <p className="co-decided">{line ?? (accepted ? "This card was accepted." : "This card was closed.")}</p>
      {note && <p className="co-line small">Your note: {note}</p>}
      {practiceDone && (
        <div className="co-next" role="group" aria-label="Next step">
          <p className="co-line">
            <strong>That was the whole loop. Next: your own code.</strong> In Setup, set up an agent and connect a repository. Your next card then
            changes real files.
          </p>
          <Link to="/setup" className="btn primary">
            Open Setup
          </Link>
        </div>
      )}
      {report && (
        <div className="co-actions">
          {openScreen ? (
            <button type="button" className={reportClass} onClick={() => openScreen(fileScreen(pkg.id, report))}>
              Open the report: {baseName(report.path)}
            </button>
          ) : (
            <a className={reportClass} href={api.outputUrl(pkg.id, report.path)} target="_blank" rel="noreferrer">
              Open the report: {baseName(report.path)}
            </a>
          )}
        </div>
      )}
      {pr && (pr.state === "opened" || pr.state === "opening") ? (
        <>
          <PullRequestLine pr={pr} packageId={pkg.id} />
          {pr.summary && (
            // What changed, why and who checked it: the same text as the pull request's description. Open
            // while the pull request waits for the person, folded once it is merged or closed.
            <details className="co-summary" open={pr.watch?.state !== "merged" && pr.watch?.state !== "closed"}>
              <summary>Summary before you merge</summary>
              <MarkdownView text={pr.summary} />
            </details>
          )}
        </>
      ) : (
        words && (
          <div>
            <p className={words.tone === "problem" ? "co-line co-pr-problem" : "co-line"} role="status">
              {words.text}
            </p>
            {words.todo && <p className="co-line small">{words.todo}</p>}
            {words.technical && (
              <details className="co-tech">
                <summary>Technical detail</summary>
                <pre className="mono">{words.technical}</pre>
              </details>
            )}
          </div>
        )
      )}
      {place && (
        <div className="co-place" role="group" aria-label="Where the work lives">
          <div className="co-place-row">
            <span className="co-place-key small muted">Branch</span>
            <span className="mono small co-place-val">{place.branch}</span>
            <CopyButton value={place.branch} what="branch name" />
          </div>
          {view.worktree_removed_at ? (
            <div className="co-place-row">
              <span className="co-place-key small muted">Folder</span>
              <span className="small co-place-val">Removed. Its files are saved in the repository.</span>
            </div>
          ) : (
            <div className="co-place-row">
              <span className="co-place-key small muted">Folder</span>
              <span className="mono small co-place-val">{place.path}</span>
              <CopyButton value={place.path} what="folder path" />
              {folderRemovable(view) && <RemoveFolderButton packageId={pkg.id} />}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
