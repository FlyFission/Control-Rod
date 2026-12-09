import { useState } from "react";
import type { PackageView } from "../../api/types.js";
import { api } from "../../api/client.js";
import { PullRequestLine } from "../../components/PullRequestLine.js";
import { usePanelScreen } from "../../components/PanelScreen.js";
import { baseName } from "../../lib/format.js";
import { decidedLine, decisionNote, finishingDecision, isFinished, pickReport, pullRequestWords, workPlace } from "../../lib/cardOutcome.js";
import { fileScreen } from "./DrawerOutputs.js";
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

/** What happened to a finished card: what was decided, the result, the pull request, where the work is. */
export function OutcomeBlock({ view }: { view: PackageView }) {
  const openScreen = usePanelScreen();
  const pkg = view.package;
  if (!isFinished(pkg)) return null;
  const decision = finishingDecision(view);
  const line = decidedLine(view);
  const note = decisionNote(decision);
  const accepted = pkg.status === "accepted";
  const report = pickReport(view.outputs ?? []);
  const pr = view.pull_request;
  const words = accepted ? pullRequestWords(pr, report !== undefined) : undefined;
  const place = accepted ? workPlace(view) : undefined;
  return (
    <section className="co-section" aria-labelledby="co-outcome-h">
      <h3 id="co-outcome-h" className="co-h muted">
        Outcome
      </h3>
      <p className="co-decided">{line ?? (accepted ? "This card was accepted." : "This card was closed.")}</p>
      {note && <p className="co-line small">Your note: {note}</p>}
      {report && (
        <div className="co-actions">
          {openScreen ? (
            <button type="button" className="btn primary" onClick={() => openScreen(fileScreen(pkg.id, report))}>
              Open the report: {baseName(report.path)}
            </button>
          ) : (
            <a className="btn primary" href={api.outputUrl(pkg.id, report.path)} target="_blank" rel="noreferrer">
              Open the report: {baseName(report.path)}
            </a>
          )}
        </div>
      )}
      {pr && (pr.state === "opened" || pr.state === "opening") ? (
        <PullRequestLine pr={pr} packageId={pkg.id} />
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
          <div className="co-place-row">
            <span className="co-place-key small muted">Folder</span>
            <span className="mono small co-place-val">{place.path}</span>
            <CopyButton value={place.path} what="folder path" />
          </div>
        </div>
      )}
    </section>
  );
}
