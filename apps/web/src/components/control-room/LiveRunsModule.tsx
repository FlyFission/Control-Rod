import { Link } from "@tanstack/react-router";
import type { ActiveRunSummary } from "../../api/types.js";
import { CardLink } from "../CardPanel.js";
import { providerName } from "../../lib/usage-limits.js";

export interface LiveRunsModuleProps {
  activeRuns: ActiveRunSummary[] | undefined;
  isError: boolean;
}

const ROLE_WORD: Record<ActiveRunSummary["role"], string> = {
  intake: "Intake",
  author: "Author",
  "pre-check": "Checker",
  "requirements-preparer": "Req prep",
  "technical-preparer": "Tech prep",
};

/**
 * Compact active author/checker runs list with runtime badge, status label,
 * and 1-click jump to /plant or the package card.
 */
export function LiveRunsModule({ activeRuns, isError }: LiveRunsModuleProps) {
  if (isError) {
    return (
      <p className="error small" role="alert">
        Active runs could not be loaded.
      </p>
    );
  }
  if (activeRuns === undefined) {
    return <p className="muted small">Loading</p>;
  }

  const running = activeRuns.filter((r) => r.status === "running");
  if (running.length === 0) {
    return (
      <div className="cr-calm-state">
        <p className="cr-calm-title">No active runs</p>
        <p className="muted small">
          Author and checker runs appear here with their live step and runtime while executing.{" "}
          <Link to="/plant">Open Plant</Link>
        </p>
      </div>
    );
  }

  return (
    <div className="cr-live-runs">
      <ul className="cr-live-list">
        {running.map((run) => (
          <li key={run.id} className="cr-live-item">
            <div className="cr-live-main">
              <div className="cr-live-title-row">
                <span className="tag mono">{ROLE_WORD[run.role] ?? run.role}</span>
                <CardLink id={run.package_id} hash={`run-${run.id}`} className="cr-live-title">
                  {run.title || run.package_id}
                </CardLink>
              </div>
              <p className="muted small">
                <span className="mono">{providerName(run.runtime.provider)}</span>
                {run.runtime.model && run.runtime.model !== "default" ? ` · ${run.runtime.model}` : ""}
                {run.label ? ` — ${run.label}` : ""}
              </p>
            </div>
            <div className="cr-live-links">
              <CardLink id={run.package_id} hash={`run-${run.id}`} className="btn small">
                Card
              </CardLink>
            </div>
          </li>
        ))}
      </ul>
      <p className="cr-live-foot small muted">
        <Link to="/plant">View full plant floor</Link>
      </p>
    </div>
  );
}
