import { runtimeName } from "./runtimeName.js";
import type { CardWorkflowRunLogEntry } from "./workflowApi.js";
import { customStageRunRole, stageAgentChoices, type WorkflowSpecV1, type WorkflowStageSpec } from "./workflowSpec.js";

type RunRole = "intake" | "author" | "pre-check";
export interface RunPreview {
  role: RunRole;
  stages: WorkflowStageSpec[];
  agent: string | null;
  overrides: string[];
}

/**
 * Preview workflow preferences only. Mirror specIntakeSteps and specStagesForRole
 * in services/api/src/work.ts. Card pins, policy and availability still apply at dispatch.
 */
export function previewRuns(spec: WorkflowSpecV1, seat: string | null, practice = false): RunPreview[] {
  const runs: RunPreview[] = [];
  const stages = spec.stages.map(stage => ({
    stage, role: stage.role === "custom" ? customStageRunRole(spec, stage.id) : stage.role,
  }));
  for (const role of ["intake", "author", "pre-check"] as const) {
    for (const item of stages) {
      const { stage } = item;
      if (item.role !== role && !(role === "pre-check" && stage.isBlindChecker && stage.role !== "custom")) continue;
      const choices = stageAgentChoices(stage).filter((id): id is string => id !== null);
      const agent = choices[0] ?? null;
      let run = runs.at(-1);
      if (!run || run.role !== role ||
          (role === "intake" && !practice && runtimeName(run.agent ?? seat) !== runtimeName(agent ?? seat))) {
        run = { role, stages: [], agent, overrides: [] };
        runs.push(run);
      }
      run.stages.push(stage);
      run.agent ??= agent;
      for (const choice of choices) {
        if (runtimeName(choice) !== runtimeName(run.agent) && !run.overrides.includes(choice)) run.overrides.push(choice);
      }
    }
  }
  return runs;
}

type SkillVersion = NonNullable<CardWorkflowRunLogEntry["skill_versions"]>[number];

// A skill can appear more than once. Pair occurrences in order within their lane.
function indexed(skills: SkillVersion[]) {
  const seen = new Map<string, number>();
  return new Map(skills.map((skill, position) => {
    const key = JSON.stringify([skill.lane, skill.skill]);
    const index = seen.get(key) ?? 0;
    seen.set(key, index + 1);
    return [key + index, { skill, position }] as const;
  }));
}

export function skillChanges(before: SkillVersion[], after: SkillVersion[]): string[] {
  const old = indexed(before);
  const changes: string[] = [];
  let last = -1;
  let reordered = false;
  for (const [key, { skill }] of indexed(after)) {
    const prior = old.get(key);
    const name = skill.lane + "/" + skill.skill;
    if (!prior) {
      changes.push("Added " + name);
      continue;
    }
    old.delete(key);
    if (prior.position < last) reordered = true;
    last = prior.position;
    const fields = [];
    if (skill.commit !== prior.skill.commit) fields.push("commit");
    if (skill.digest !== prior.skill.digest) fields.push("digest");
    if (skill.agent !== prior.skill.agent) fields.push("agent preference");
    if (skill.forked !== prior.skill.forked) fields.push("fork status");
    if (fields.length) changes.push(name + " · " + fields.join(", "));
  }
  for (const { skill } of old.values()) changes.push("Removed " + skill.lane + "/" + skill.skill);
  if (reordered) changes.push("Skill order changed");
  return changes;
}
