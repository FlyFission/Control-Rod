import type { PackageView } from "../../api/types.js";
import type { EngineeringMode } from "../../lib/mode.js";
import { currentPre, findingsSummary, stageItems, stageSentence, type StageState } from "../../lib/cardOutcome.js";
import "./card-outcome.css";

const MARK: Record<StageState, string> = { done: "✓", current: "●", skipped: "–", upcoming: "○" };
const SAID: Record<StageState, string> = { done: "done", current: "you are here", skipped: "skipped", upcoming: "not yet" };

/** Lead with the current version. Keep the stage history available without competing with the decision. */
export function WhereThisStands({ view, mode, onReview }: { view: PackageView; mode: EngineeringMode; onReview?: () => void }) {
  const closed = view.package.status === "closed";
  const items = closed ? [] : stageItems(view, mode);
  const findings = currentPre(view)?.findings;
  const outside = view.scope_drift?.outside.length ?? 0;
  return (
    <section className="co-where" aria-labelledby="co-where-h">
      <h3 id="co-where-h" className="sr-only">
        Where this stands
      </h3>
      <p className="co-sentence">{stageSentence(view)}</p>
      {view.package.status === "in-verification" && onReview && (findings?.length || outside > 0) && (
        <div className="co-risk small">
          {findings && findings.length > 0 && <span>{findingsSummary(findings)}</span>}
          {outside > 0 && <span>{outside} {outside === 1 ? "file changed" : "files changed"} outside the fix scope</span>}
          <button type="button" className="bd-link small" onClick={onReview}>Review evidence</button>
        </div>
      )}
      {items.length > 0 && (
        <details className="co-tech">
          <summary className="muted">Workflow stages</summary>
          <ol className="co-stages">
            {items.map((s) => (
              <li key={s.id} className={`co-stage co-${s.state}`} {...(s.state === "current" ? { "aria-current": "step" as const } : {})}>
                <span className="co-mark" aria-hidden="true">
                  {MARK[s.state]}
                </span>
                <span>{s.label}</span>
                <span className="sr-only"> ({SAID[s.state]})</span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
