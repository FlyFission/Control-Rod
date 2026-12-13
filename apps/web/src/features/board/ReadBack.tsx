import type { WorkPackage } from "../../api/types.js";

/**
 * Three-way communication, the read-back: before a card starts, the agent's draft says the request
 * back in its own words, the plan as the steps it will meet, and the choices it would make that the
 * person should confirm. The person confirms once (the drawer's Release) or fixes the words, and the
 * card then runs on its own. Shown only while a draft waits for that confirmation.
 */
export function ReadBack({ pkg, onFix }: { pkg: WorkPackage; onFix?: () => void }) {
  const plan = pkg.acceptance_criteria;
  const confirm = (pkg.assumptions ?? []).filter((a) => a.requires_confirmation);
  return (
    <div className="bd-readback" aria-label="What the agent heard">
      {pkg.objective.trim() && (
        <>
          <h4 className="small muted">What I heard</h4>
          <p className="small">{pkg.objective}</p>
        </>
      )}
      {plan.length > 0 && (
        <>
          <h4 className="small muted">My plan</h4>
          <ol className="bd-drawer-list">
            {plan.map((c, i) => (
              <li key={i} className="small">
                {c}
              </li>
            ))}
          </ol>
        </>
      )}
      {confirm.length > 0 && (
        <>
          <h4 className="small muted">{confirm.length === 1 ? "One choice to confirm" : `${confirm.length} choices to confirm`}</h4>
          <ul className="bd-drawer-list">
            {confirm.map((a) => (
              <li key={a.id} className="small">
                {a.statement}
              </li>
            ))}
          </ul>
        </>
      )}
      {onFix && (
        <button type="button" className="bd-link small" onClick={onFix}>
          Not quite? Fix the words
        </button>
      )}
    </div>
  );
}
