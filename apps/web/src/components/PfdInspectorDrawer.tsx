import { useMemo, useState } from "react";
import { AGENTS } from "../lib/agents.js";
import type { Council, FlowStep } from "../lib/councilFlow.js";
import {
  displayNameForAgent,
  formatSkillLabel,
  STAGE_DUTY,
  stageDefaultAgent,
  type WorkflowSpecV1,
  type WorkflowStageSpec,
  type WorkflowValidationResult,
} from "../lib/workflowSpec.js";
import { AgentMark } from "./AgentMark.js";
import { KeyGlyph, STOP_LABEL } from "./workflowParts.js";

export interface PfdInspectorDrawerProps {
  step: FlowStep;
  spec: WorkflowSpecV1;
  council: Council;
  validation: WorkflowValidationResult;
  onClose: () => void;
  onAssignAgentToSkill: (blockId: string, agentId: string | null) => void;
  onAddSkillToStage: (stageId: string, skill: { packId: string; skill: string; label?: string; agent?: string | null }) => void;
  onRemoveSkillFromStage: (stageId: string, blockId: string) => void;
  onOpenPortSkills: () => void;
}

/** Maps a PFD step ID to the matching editable WorkflowStageSpec(s) in spec.stages. */
function matchingStagesForStep(step: FlowStep, stages: readonly WorkflowStageSpec[]): WorkflowStageSpec[] {
  if (step.id === "plan") return stages.filter((s) => s.role === "intake" || s.id === "brainstorm" || s.id === "plan");
  if (step.id === "author" || step.id === "fallback") return stages.filter((s) => s.role === "author" || s.role === "custom");
  if (step.id === "check" || step.id === "fallback-check") return stages.filter((s) => s.role === "pre-check" || s.isBlindChecker);
  if (step.id === "merge" || step.id === "approve" || step.id === "dispute") return stages.filter((s) => s.role === "review");
  if (step.id === "ship") return stages.filter((s) => s.role === "ship");
  return [];
}

export function PfdInspectorDrawer({
  step,
  spec,
  council,
  validation,
  onClose,
  onAssignAgentToSkill,
  onAddSkillToStage,
  onRemoveSkillFromStage,
  onOpenPortSkills,
}: PfdInspectorDrawerProps) {
  const [showBrief, setShowBrief] = useState(false);
  const [quickSkillKey, setQuickSkillKey] = useState("");

  const matchedStages = useMemo(() => matchingStagesForStep(step, spec.stages), [step, spec.stages]);
  const primaryStage = matchedStages[0];

  const availableLaneSkills = useMemo(() => {
    const out: Array<{ key: string; packId: string; packName: string; skill: string; label: string }> = [];
    for (const lane of spec.lanes) {
      if (!lane.enabled) continue;
      for (const entry of lane.skills) {
        out.push({
          key: `${lane.id}::${entry.skill}`,
          packId: lane.id,
          packName: lane.name,
          skill: entry.skill,
          label: entry.label ?? formatSkillLabel(entry.skill),
        });
      }
    }
    return out;
  }, [spec.lanes]);

  const compiledBrief = useMemo(() => {
    const lines: string[] = [];
    lines.push(`# Station: ${step.title}`);
    lines.push(`Workflow: ${spec.name} (${spec.contextDepth === "nuclear" ? "Nuclear depth" : "Light depth"})`);
    if (step.seat) {
      lines.push(`Assigned seat: ${step.seat.name} (${step.seat.vendor}) — ${step.seat.ready ? "Ready" : "Not ready"}`);
    } else if (step.kind === "you") {
      lines.push(`Operator gate: ${step.stop ? STOP_LABEL[step.stop] : "Human check-in"}`);
    }
    if (primaryStage) {
      if (primaryStage.role === "review" || primaryStage.role === "ship") {
        lines.push(`Duty: ${STAGE_DUTY[primaryStage.role]}`);
      }
      if (primaryStage.isBlindChecker) {
        lines.push("Constraint: Blind verification — sees plan and deliverable only; never author's vendor or transcript.");
      }
    }
    const allBlocks = matchedStages.flatMap((st) => st.skills);
    if (allBlocks.length > 0) {
      lines.push("", "## Active skills (in execution order)");
      allBlocks.forEach((b, idx) => {
        const lane = spec.lanes.find((l) => l.id === b.packId);
        const entry = lane?.skills.find((s) => s.skill === b.skill);
        const agentStr = b.agent ? `agent=${displayNameForAgent(b.agent)}` : "agent=stage default";
        const digestStr = entry?.digest ? `digest=${entry.digest.slice(0, 14)}…` : "digest=pinned";
        lines.push(`${idx + 1}. ${b.label ?? formatSkillLabel(b.skill)} (${b.packId}:${b.skill}) [${agentStr}, ${digestStr}]`);
      });
    }
    return lines.join("\n");
  }, [step, spec, primaryStage, matchedStages]);

  const handleQuickAdd = () => {
    if (!primaryStage || !quickSkillKey) return;
    const found = availableLaneSkills.find((s) => s.key === quickSkillKey);
    if (!found) return;
    onAddSkillToStage(primaryStage.id, {
      packId: found.packId,
      skill: found.skill,
      label: found.label,
    });
    setQuickSkillKey("");
  };

  return (
    <aside className="wfs-inspector" aria-label={`Inspector for ${step.title}`}>
      <div className="wfs-inspector-head">
        <div className="wfs-inspector-title-wrap">
          <span className="wfs-inspector-eyebrow">
            {step.kind === "you"
              ? "Operator gate"
              : step.kind === "decision"
                ? "Process decision"
                : step.role === "checker"
                  ? "Blind checker station"
                  : step.role === "fallback"
                    ? "Stand-in station"
                    : "Process station"}
          </span>
          <h3 className="wfs-inspector-title">{step.title}</h3>
        </div>
        <button type="button" className="wfe-icon-btn" onClick={onClose} aria-label="Close inspector" title="Close inspector">
          ×
        </button>
      </div>

      <p className="wfs-inspector-detail">{step.detail}</p>

      <div className="wfs-inspector-section">
        <span className="wfs-inspector-label">Performer &amp; Policy</span>
        {step.kind === "you" ? (
          <div className="wfs-inspector-card wfs-inspector-you">
            <span className="wf-you-badge">
              <KeyGlyph /> You
            </span>
            <span className="wf-stop">{step.stop ? STOP_LABEL[step.stop] : "Optional"}</span>
          </div>
        ) : step.seat ? (
          <div className="wfs-inspector-card">
            <AgentMark id={step.seat.id} name={step.seat.name} size={28} />
            <div className="wfs-inspector-seat-meta">
              <strong>{step.seat.name}</strong>
              <span className={`wf-lamp ${step.seat.ready ? "ready" : "waiting"}`}>
                {step.seat.ready ? "Ready" : "Waiting"} · {step.seat.vendor}
              </span>
            </div>
            {step.role === "checker" && <span className="wfe-pill wfe-pill-checker">Independent · blind</span>}
          </div>
        ) : (
          <div className="wfs-inspector-card muted small">Control Rod routing logic</div>
        )}
      </div>

      {matchedStages.length > 0 && (
        <div className="wfs-inspector-section">
          <div className="wfs-inspector-sec-head">
            <span className="wfs-inspector-label">
              Attached skills ({matchedStages.reduce((n, st) => n + st.skills.length, 0)})
            </span>
            <button type="button" className="wfe-btn wfe-btn-ghost wfs-btn-xs" onClick={onOpenPortSkills}>
              + Port skills
            </button>
          </div>

          {matchedStages.map((stage) => {
            const stageDefault = stageDefaultAgent(stage, council);
            return (
              <div key={stage.id} className="wfs-inspector-stage-group">
                {matchedStages.length > 1 && <div className="wfs-inspector-stage-name">{stage.label}</div>}
                {stage.skills.length === 0 ? (
                  <p className="muted small">No skills attached to {stage.label} yet.</p>
                ) : (
                  <ul className="wfs-inspector-skill-list">
                    {stage.skills.map((block) => {
                      const issues = validation.blockViolations[block.id] ?? [];
                      return (
                        <li key={block.id} className={`wfs-inspector-skill${issues.length > 0 ? " has-error" : ""}`}>
                          <div className="wfs-inspector-skill-top">
                            <div>
                              <strong>{block.label ?? formatSkillLabel(block.skill)}</strong>
                              <span className="wfs-inspector-pack mono">{block.packId}</span>
                            </div>
                            <button
                              type="button"
                              className="wfe-icon-btn wfe-icon-danger"
                              aria-label={`Remove ${block.label ?? block.skill} from ${stage.label}`}
                              onClick={() => onRemoveSkillFromStage(stage.id, block.id)}
                            >
                              ×
                            </button>
                          </div>
                          <div className="wfs-inspector-skill-assign">
                            <label className="sr-only" htmlFor={`ins-agent-${block.id}`}>
                              Agent override for {block.label ?? block.skill}
                            </label>
                            <select
                              id={`ins-agent-${block.id}`}
                              className="wfe-select wfs-select-sm"
                              value={block.agent ?? ""}
                              onChange={(e) => onAssignAgentToSkill(block.id, e.target.value || null)}
                            >
                              <option value="">
                                Stage default ({stageDefault ? displayNameForAgent(stageDefault) : "Unassigned"})
                              </option>
                              {AGENTS.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.name}
                                  {a.runnable ? "" : " (not sandboxed)"}
                                </option>
                              ))}
                              {spec.userModels.map((m) => (
                                <option key={m} value={`user:${m}`}>
                                  {m} (custom model)
                                </option>
                              ))}
                            </select>
                          </div>
                          {issues.map((iss, i) => (
                            <p key={i} className="wfe-skill-alert" role="alert">
                              {iss.message}
                            </p>
                          ))}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}

          {primaryStage && primaryStage.role !== "review" && primaryStage.role !== "ship" && (
            <div className="wfs-inspector-add-row">
              <select
                aria-label={`Add skill to ${primaryStage.label}`}
                className="wfe-select wfs-select-sm"
                value={quickSkillKey}
                onChange={(e) => setQuickSkillKey(e.target.value)}
              >
                <option value="">Add skill to {primaryStage.label}…</option>
                {availableLaneSkills.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.packName}: {item.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="wfe-btn wfs-btn-xs"
                disabled={!quickSkillKey}
                onClick={handleQuickAdd}
              >
                Add
              </button>
            </div>
          )}
        </div>
      )}

      <div className="wfs-inspector-section">
        <button
          type="button"
          className="wfe-btn wfe-btn-ghost wfs-brief-toggle"
          aria-expanded={showBrief}
          onClick={() => setShowBrief((v) => !v)}
        >
          {showBrief ? "Hide compiled brief" : "Preview compiled brief"}
        </button>
        {showBrief && (
          <pre className="wfs-brief-preview mono" aria-label="Compiled agent brief preview">
            {compiledBrief}
          </pre>
        )}
      </div>
    </aside>
  );
}
