import type { CouncilFlow } from "../lib/councilFlow.js";
import type { WorkflowSpecV1, WorkflowValidationResult } from "../lib/workflowSpec.js";

export interface AnnunciatorStripProps {
  spec: WorkflowSpecV1;
  councilFlow: CouncilFlow;
  validation: WorkflowValidationResult;
}

/**
 * ISA-101 style safety annunciator strip: calm and near-monochrome when every invariant holds,
 * unmistakable amber/red only when an operator action or governance violation is present.
 */
export function AnnunciatorStrip({ spec, councilFlow, validation }: AnnunciatorStripProps) {
  const blindErrors = validation.errors.filter((e) => /blind|vendor|independent|same/i.test(`${e.code} ${e.message}`));
  const blindOk = blindErrors.length === 0 && Boolean(councilFlow.council.checker);

  const armedGates = councilFlow.steps.filter(
    (s) => s.kind === "you" && (s.stop === "on" || s.stop === "always"),
  ).length;

  const totalSkills = spec.stages.reduce((acc, s) => acc + s.skills.length, 0);
  const nuclearLane = spec.lanes.find((l) => l.id === "nuclear-grade" && l.enabled);
  const nuclearModified = Boolean(nuclearLane?.forked);

  const standIn =
    councilFlow.council.fallbacks.find((s) => s.ready) ?? councilFlow.council.fallbacks[0];

  return (
    <div className="wfs-annunciator" role="status" aria-label="Workflow safety invariants">
      <div className={`wfs-ann-item ${blindErrors.length > 0 ? "is-error" : blindOk ? "is-ok" : "is-warn"}`}>
        <span className="wfs-ann-lamp" aria-hidden="true" />
        <span className="wfs-ann-label">Blind independence</span>
        <strong className="wfs-ann-value">
          {blindErrors.length > 0
            ? `${blindErrors.length} violation${blindErrors.length > 1 ? "s" : ""}`
            : blindOk
              ? `OK (${councilFlow.council.checker!.name})`
              : "No checker ready"}
        </strong>
      </div>

      <span className="wfs-ann-sep" aria-hidden="true">·</span>

      <div className="wfs-ann-item is-amber">
        <span className="wfs-ann-lamp" aria-hidden="true" />
        <span className="wfs-ann-label">Passkey gates</span>
        <strong className="wfs-ann-value">{armedGates} armed</strong>
      </div>

      <span className="wfs-ann-sep" aria-hidden="true">·</span>

      <div className={`wfs-ann-item ${nuclearModified ? "is-warn" : "is-ok"}`}>
        <span className="wfs-ann-lamp" aria-hidden="true" />
        <span className="wfs-ann-label">Digests</span>
        <strong className="wfs-ann-value">
          {nuclearModified
            ? "Nuclear lane modified"
            : spec.contextDepth === "nuclear"
              ? "Nuclear verified"
              : `${spec.lanes.filter((l) => l.enabled).length} pack${spec.lanes.filter((l) => l.enabled).length === 1 ? "" : "s"} pinned`}
        </strong>
      </div>

      <span className="wfs-ann-sep" aria-hidden="true">·</span>

      <div className={`wfs-ann-item ${standIn?.ready ? "is-ok" : "is-muted"}`}>
        <span className="wfs-ann-lamp" aria-hidden="true" />
        <span className="wfs-ann-label">Stand-in</span>
        <strong className="wfs-ann-value">
          {standIn ? (standIn.ready ? `${standIn.name} ready` : `${standIn.name} waiting`) : "None seated"}
        </strong>
      </div>

      <div className="wfs-ann-right">
        <span className="mono">
          {spec.stages.length} stages · {totalSkills} skills · {spec.contextDepth === "nuclear" ? "Nuclear" : "Light"}
        </span>
      </div>
    </div>
  );
}
