import type { PackageView } from "../../api/types.js";
import { isInconclusive } from "./DecisionHelp.js";
import { usePanelScreen } from "../../components/PanelScreen.js";
import { attemptsLine, checkedBy, findingsSummary, splitFinding } from "../../lib/cardOutcome.js";
import { fileScreen } from "./DrawerOutputs.js";
import "./card-outcome.css";

/** The checker's findings, one readable block each: headline, location, suggested fix, then the detail folded away. */
export function FindingsList({ view }: { view: PackageView }) {
  const openScreen = usePanelScreen();
  const pre = view.pre_check;
  if (!pre) return null;
  const historical = pre.package_revision !== view.package.revision;
  const attempts = historical ? undefined : attemptsLine(view);
  const source = {
    runs: (view.runs ?? []).filter((r) => r.package_revision === pre.package_revision),
    checker_attempts: (view.checker_attempts ?? []).filter((a) => a.package_revision === pre.package_revision),
  };
  const outputFor = (path: string) => {
    // An earlier finding must never open a same-named file from the current version.
    if (historical) return undefined;
    const p = path.replace(/^\.?\/+/, "").replace(/^out\//, "");
    return view.outputs.find((o) => o.path === p || o.path === path);
  };
  return (
    <div className="co-findings">
      <p className="small">
        {checkedBy(source)}. {findingsSummary(pre.findings)}.
      </p>
      {/* While the decision area above says it, this line would only repeat it. */}
      {attempts && !isInconclusive(view) && <p className="small muted">{attempts}</p>}
      {pre.findings.length === 0 ? (
        <p className="small muted">No findings.</p>
      ) : (
        <ul className="co-finding-list" aria-label="Findings">
          {pre.findings.map((f) => {
            const parts = splitFinding(f);
            const scope = f.scope_paths ?? [];
            const out = parts.where ? outputFor(parts.where.path) : undefined;
            const hasMore = f.evidence !== undefined || scope.length > 0 || parts.more !== undefined;
            return (
              <li key={f.id} className="co-finding">
                <p className="co-finding-head">
                  <span className={`tag sev-${f.severity}`}>{f.severity}</span> {parts.headline}
                </p>
                {parts.where && (
                  <p className="small">
                    <span className="muted">Where: </span>
                    <span className="mono">{parts.where.text}</span>
                    {out && openScreen && (
                      <>
                        {" "}
                        <button type="button" className="bd-link small" onClick={() => openScreen(fileScreen(view.package.id, out))}>
                          Open the file
                        </button>
                      </>
                    )}
                  </p>
                )}
                {parts.fix && (
                  <p className="small">
                    <strong>Suggested fix:</strong> {parts.fix}
                  </p>
                )}
                {hasMore && (
                  <details className="co-saw">
                    <summary>What the checker saw</summary>
                    <div>
                      {parts.more && <p className="small">{parts.more}</p>}
                      {f.evidence !== undefined && <p className="small">{f.evidence}</p>}
                      {scope.length > 0 && (
                        <div>
                          <span className="small muted">Fix only:</span>
                          <div className="co-chips">
                            {scope.map((p) => (
                              <span key={p} className="co-chip mono">
                                {p}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </details>
                )}
                {f.resolution !== undefined && <p className="small muted">Resolution: {f.resolution}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
