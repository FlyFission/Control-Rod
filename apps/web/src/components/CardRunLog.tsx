import { useEffect, useState } from "react";
import { workflowApi, type CardWorkflowRunLogEntry as Entry } from "../lib/workflowApi.js";
import { skillChanges } from "../lib/workflowRuns.js";

function Comparison({ entry, older }: { entry: Entry; older: Entry[] }) {
  if (!entry.role || entry.problem) return null;
  // The server returns newest first. Don't compare different planning steps, or
  // silently jump over an incomplete record to get a more convenient baseline.
  const previous = older.find(other => other.role === entry.role &&
    other.intake_step?.step === entry.intake_step?.step && other.intake_step?.of === entry.intake_step?.of);
  if (!previous) return null;
  if (previous.problem || !previous.skill_versions?.length || !entry.skill_versions?.length) {
    return <span className="muted small">Comparison unavailable. One record is incomplete or blocked.</span>;
  }
  const changes = skillChanges(previous.skill_versions, entry.skill_versions);
  const unknown = [...previous.skill_versions, ...entry.skill_versions].some(s =>
    !s.digest || !s.commit || s.digest === "unknown" || s.commit === "unknown");
  return (
    <div className="small">
      <strong>Compared with {previous.at}</strong>
      {changes.length ? <ul>{changes.map((change, i) => <li key={i}>{change}</li>)}</ul> :
        !unknown && " · Same recorded skill versions and skill preferences"}
      {unknown && <div>Some versions are unknown. Comparison is partial.</div>}
    </div>
  );
}

export function CardRunLog({ packageId }: { packageId: string }) {
  const [runs, setRuns] = useState<Entry[] | "loading" | "error">("loading");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    setRuns("loading");
    workflowApi.getCardWorkflowLog(packageId).then(
      log => { if (active) setRuns(log.runs); },
      () => { if (active) setRuns("error"); },
    );
    return () => { active = false; };
  }, [packageId, refresh]);

  return (
    <section className="wfe-lanes wfe-run-log" aria-label="Recorded card skill versions">
      <div className="wfe-lanes-head">
        <h2 className="wfe-lanes-title">Card run log</h2>
        <button type="button" className="wfe-btn" disabled={runs === "loading"} onClick={() => setRefresh(n => n + 1)}>
          {runs === "error" ? "Retry loading log" : "Refresh log"}
        </button>
      </div>
      <p className="wfe-tray-hint">
        Up to 25 recent workflow records for {packageId}, newest first. Each comparison uses the preceding record for the same role and planning step.
        Agent preferences show what the skill requested. See the card for who ran it.
      </p>
      {runs === "loading" ? <p role="status">Loading run log…</p> :
       runs === "error" ? <p role="alert">Could not load the run log for this card.</p> :
       runs.length === 0 ? <p className="muted small">No workflow records found for this card.</p> : (
        <ol className="wfe-diff-list">
          {runs.map((entry, index) => (
            <li key={entry.eventId} className="wfe-lane">
              <div className="wfe-lane-meta">
                <strong>{entry.role ?? "Run"}</strong>
                <span>{entry.workflow ?? "Workflow"}</span>
                {entry.spec_version && <span className="mono">Schema {entry.spec_version}</span>}
                <span>{entry.at}</span>
                {entry.nuclear_lane_modified?.modified && <span className="wfe-pill wfe-pill-amber">Nuclear lane modified</span>}
              </div>
              {entry.intake_step && <div>Planning {entry.intake_step.step} of {entry.intake_step.of} · {entry.intake_step.stages.join(" → ")}</div>}
              {entry.problem && <strong className="wfe-run-warning">Workflow problem · {entry.problem}</strong>}
              {entry.auto_updated_lanes?.map(lane => <div key={lane.laneId}>Auto-updated {lane.laneId} · {lane.summary}</div>)}
              <Comparison entry={entry} older={runs.slice(index + 1)} />
              {entry.skill_versions?.length ? (
                <details>
                  <summary>Skill versions ({entry.skill_versions.length})</summary>
                  <ol>
                    {entry.skill_versions.map((s, i) => (
                      <li key={i}>
                        <strong>{s.lane}/{s.skill}</strong>{s.forked && " · Fork"}{s.agent && " · Requested " + s.agent}
                        <div className="mono">Commit {s.commit || "unknown"}</div>
                        <div className="mono">Digest {s.digest || "unknown"}</div>
                      </li>
                    ))}
                  </ol>
                </details>
              ) : <span className="muted small">No skill versions recorded.</span>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
