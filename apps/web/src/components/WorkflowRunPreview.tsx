import { AGENT_STATE_WORD, type AgentRow } from "../lib/agents.js";
import { runtimeName } from "../lib/runtimeName.js";
import { previewRuns, type RunPreview } from "../lib/workflowRuns.js";
import { displayNameForAgent, type WorkflowSpecV1 } from "../lib/workflowSpec.js";

const names = { intake: "Planning", author: "Author", "pre-check": "Blind check" };

function availability(agent: string | null, rows: readonly AgentRow[]) {
  if (!agent) return null;
  const row = rows.find(r => r.info.id === runtimeName(agent));
  if (!row) return "Readiness unknown";
  if (row.state !== "ready") return AGENT_STATE_WORD[row.state];
  return row.seated ? null : "Benched";
}

function RunList({ runs, rows, practice }: { runs: RunPreview[]; rows: readonly AgentRow[]; practice: boolean }) {
  return (
    <ol className="wfe-run-list">
      {runs.map(({ role, stages, agent, overrides }, i) => {
        const warning = practice ? null : availability(agent, rows);
        const skills = stages.flatMap(s => s.skills);
        return (
          <li key={i}>
            <span className="mono">{String(i + 1).padStart(2, "0")}</span>
            <div>
              <strong>{names[role]} · {practice ? (role === "pre-check" ? "Practice checker" : "Practice agent") :
                agent ? displayNameForAgent(agent) : "Project default"}</strong>
              {warning && <span className="wfe-run-warning"> · {warning}</span>}
              <div>{stages.map(s => s.label).join(" → ")}</div>
              {!practice && overrides.length > 0 && (
                <div className="wfe-run-warning">One agent takes this run. Unused choices include {overrides.map(displayNameForAgent).join(", ")}.</div>
              )}
              {skills.length > 0 && (
                <details>
                  <summary>{skills.length} {skills.length === 1 ? "skill" : "skills"}</summary>
                  <ol>{skills.map((s, index) => <li key={index}>{s.label ?? s.skill} · {s.packId}</li>)}</ol>
                </details>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

interface Props {
  spec: WorkflowSpecV1;
  before: WorkflowSpecV1 | null;
  seat: string | null;
  card: boolean;
  rows: readonly AgentRow[];
  practice: boolean;
}

export function WorkflowRunPreview({ spec, before, rows, practice, seat, card }: Props) {
  const groups = (flow: WorkflowSpecV1) => previewRuns(flow, seat, practice).filter(r => !card || r.role !== "intake");
  const runs = groups(spec);
  const prior = before && groups(before);
  const issues = practice ? 0 : runs.filter(r => availability(r.agent, rows) || r.overrides.length).length;
  const count = (n: number) => n + (n === 1 ? " run" : " runs");
  return (
    <details className="wfe-run-preview">
      <summary>
        <strong>Preview runs</strong>
        <span> · {prior && prior.length !== runs.length && <>{count(prior.length)} → </>}{count(runs.length)}</span>
        {issues > 0 && <span className="wfe-run-warning"> · {issues} {issues === 1 ? "warning" : "warnings"}</span>}
      </summary>
      <div className="wfe-run-columns">
        {prior && <div><h3>Before edits</h3><RunList runs={prior} rows={rows} practice={practice} /></div>}
        <div>
          <h3>{prior ? "Your draft" : "Editor settings"}</h3>
          <RunList runs={runs} rows={rows} practice={practice} />
        </div>
      </div>
      <p className="muted small">
        {card && "Planning happens before the card exists. Card edits apply after planning. "}
        {practice ? "Practice uses bundled agents and one planning pass." :
          "Each row groups configured stages that share one agent. Card choices, availability and policy can change who runs them."}
        {" "}This preview starts no work. Required checks still apply.
      </p>
    </details>
  );
}
