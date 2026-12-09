import type { DecisionKind, PackageView } from "../../api/types.js";
import { allEnvironmentFindings, attemptsLine, currentPre, decisionHelp } from "../../lib/cardOutcome.js";
import "./card-outcome.css";

/** Whether the pre-check of this card, now in verification, came back inconclusive. */
export function isInconclusive(view: PackageView): boolean {
  return view.package.status === "in-verification" && currentPre(view)?.outcome === "inconclusive";
}

/** Above the decision buttons: what "inconclusive" means, and whether the findings are about the environment. */
export function InconclusiveNote({ view }: { view: PackageView }) {
  if (!isInconclusive(view)) return null;
  const findings = currentPre(view)?.findings ?? [];
  const env = allEnvironmentFindings(findings);
  const attempts = attemptsLine(view);
  return (
    <div className="co-inconclusive">
      <p className="small">The checker could not confirm this work. It did not find it wrong.</p>
      {env && (
        <p className="small">
          {findings.length === 1 ? "The finding is" : `All ${findings.length} findings are`} about the checking environment, not the work itself. Sending it back to the agent is unlikely to change{" "}
          {findings.length === 1 ? "it" : "them"}.
        </p>
      )}
      {attempts && <p className="small muted">{attempts}</p>}
    </div>
  );
}

/** One line per choice on offer: what pressing it really does. */
export function DecisionHelpList({ kinds, labelOf, findingCount }: { kinds: readonly DecisionKind[]; labelOf: (k: DecisionKind) => string; findingCount: number }) {
  if (kinds.length === 0) return null;
  return (
    <ul className="co-help-list" aria-label="What each choice does">
      {kinds.map((k) => (
        <li key={k} id={`co-help-${k}`}>
          <strong>{labelOf(k)}:</strong> {decisionHelp(k, findingCount)}
        </li>
      ))}
    </ul>
  );
}
