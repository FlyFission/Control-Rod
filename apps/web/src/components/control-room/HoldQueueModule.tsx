import { Link } from "@tanstack/react-router";
import type { ActiveRunSummary, UsageProvider } from "../../api/types.js";
import { CardLink } from "../CardPanel.js";
import { providerName, readWindow, shortDuration, windowObservedAt } from "../../lib/usage-limits.js";

export interface HoldQueueModuleProps {
  activeRuns: ActiveRunSummary[] | undefined;
  isError: boolean;
  providers: UsageProvider[];
  now: number;
  readAt?: string | null;
}

/**
 * Hold Queue module: cards paused on usage limits (or other holds), with refueling countdown
 * and 1-click link to view/reassign; calm finished state when clear.
 */
export function HoldQueueModule({ activeRuns, isError, providers, now, readAt }: HoldQueueModuleProps) {
  if (isError) {
    return (
      <p className="error small" role="alert">
        Hold queue could not be loaded.
      </p>
    );
  }
  if (activeRuns === undefined) {
    return <p className="muted small">Loading</p>;
  }

  const held = activeRuns.filter((r) => r.status === "queued" && (r.waiting_cause !== undefined || r.waiting_reason !== undefined));
  if (held.length === 0) {
    return (
      <div className="cr-calm-state">
        <span className="cr-calm-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" focusable="false">
            <path d="M5 12.5 10 17.5 19 7" fill="none" stroke="currentColor" strokeWidth="2" />
          </svg>
        </span>
        <div>
          <p className="cr-calm-title">No cards held on limits</p>
          <p className="muted small">Queued work runs immediately while seated fuel reserves stay above threshold.</p>
        </div>
      </div>
    );
  }

  const resetFor = (providerId: string): number | null => {
    const prov = providers.find((p) => p.id === providerId);
    if (!prov) return null;
    let soonest: number | null = null;
    for (const w of prov.windows) {
      const r = readWindow(w, now, windowObservedAt(w, prov, readAt));
      if (!r.stale && r.resetsInMs !== null && (soonest === null || r.resetsInMs < soonest)) {
        soonest = r.resetsInMs;
      }
    }
    return soonest;
  };

  return (
    <ul className="cr-queue-list">
      {held.map((run) => {
        const isLimitHold = run.waiting_cause === "usage-limit";
        const refuelMs = isLimitHold ? resetFor(run.runtime.provider) : null;
        return (
          <li key={run.id} className={`cr-queue-item${isLimitHold ? " is-limit" : ""}`}>
            <div className="cr-queue-main">
              <CardLink id={run.package_id} hash={`run-${run.id}`} className="cr-queue-title">
                {run.title || run.package_id}
              </CardLink>
              <span className="muted small mono">
                {run.package_id} · {run.role} · {providerName(run.runtime.provider)}
              </span>
              {run.waiting_reason && <p className="small cr-queue-reason">{run.waiting_reason}</p>}
            </div>
            <div className="cr-queue-actions">
              {refuelMs !== null && (
                <span className="tag mono">Refueling in {shortDuration(refuelMs)}</span>
              )}
              <Link to="/agents" className="btn small">
                Shift seat
              </Link>
              <CardLink id={run.package_id} hash={`run-${run.id}`} className="btn small">
                Open card
              </CardLink>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
