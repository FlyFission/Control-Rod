/**
 * Skill conflicts. packs/workflows/skill-jobs.json names the job each known upstream skill does
 * (the test-first rule, the review format, the plan format, ...). Two different skills with the same
 * job in one workflow give the agent two rules for one thing, so a workflow keeps one skill per job.
 * Skills with no job are add-ons and layer onto any workflow. A skill can also expect something a
 * Control Rod run does not give it (sub-agents, a person to answer mid-run, pushing); those warn.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface SkillJobEntry {
  job?: string;
  needs?: string[];
  note?: string;
}

export interface SkillJobPack {
  upstream?: string;
  aliases?: string[];
  skills: Record<string, SkillJobEntry>;
}

export interface SkillJobTable {
  jobs: Record<string, string>;
  needs: Record<string, string>;
  packs: Record<string, SkillJobPack>;
}

export interface SkillJobBlock {
  id: string;
  packId: string;
  skill: string;
  label?: string;
}

export interface SkillJobStage {
  id: string;
  role: string;
  skills: SkillJobBlock[];
}

export interface SkillJobLane {
  id: string;
  source?: { url?: string };
}

export interface SkillJobIssue {
  code: "skill_job_conflict" | "skill_need_unmet";
  severity: "error" | "warning";
  message: string;
  stageId?: string;
  blockIds: string[];
}

let cached: SkillJobTable | null = null;

/** The table shipped in packs/workflows/skill-jobs.json (same path from src/ and dist/). */
export function loadSkillJobs(): SkillJobTable {
  if (!cached) {
    const path = fileURLToPath(new URL("../../../packs/workflows/skill-jobs.json", import.meta.url));
    cached = JSON.parse(readFileSync(path, "utf8")) as SkillJobTable;
  }
  return cached;
}

const normalUrl = (u: string) => u.trim().toLowerCase().replace(/\.git$/, "").replace(/\/+$/, "");

/** Finds the table's pack for a lane: by id, by alias, or by the lane's upstream URL. */
function packFor(table: SkillJobTable, laneId: string, laneUrl: string | undefined): SkillJobPack | null {
  for (const [id, pack] of Object.entries(table.packs)) {
    if (id === laneId || pack.aliases?.includes(laneId)) return pack;
    if (laneUrl && pack.upstream && normalUrl(pack.upstream) === normalUrl(laneUrl)) return pack;
  }
  return null;
}

const bare = (skill: string) => (skill.includes(":") ? skill.slice(skill.indexOf(":") + 1) : skill);

/** Review and Ship are not agent work, so skills left there never run and cannot conflict. */
const runs = (role: string) => role !== "review" && role !== "ship";

/**
 * One error per job that two or more different skills claim across the workflow's agent stages,
 * and one warning per skill whose needs a run cannot meet. Unknown skills are not checked.
 */
export function skillJobIssues(
  stages: readonly SkillJobStage[],
  lanes: readonly SkillJobLane[],
  table: SkillJobTable = loadSkillJobs(),
): SkillJobIssue[] {
  const laneUrl = new Map(lanes.map((l) => [l.id, l.source?.url]));
  const byJob = new Map<string, Map<string, { label: string; blockIds: string[] }>>();
  const needSeen = new Map<string, { entry: SkillJobEntry; label: string; stageId: string; blockIds: string[] }>();

  for (const stage of stages) {
    if (!runs(stage.role)) continue;
    for (const block of stage.skills) {
      const pack = packFor(table, block.packId, laneUrl.get(block.packId));
      const name = bare(block.skill);
      const entry = pack?.skills[name];
      if (!entry) continue;
      const key = `${block.packId}:${name}`;
      const label = block.label ?? name;
      if (entry.job) {
        const skills = byJob.get(entry.job) ?? new Map();
        const seen = skills.get(key) ?? { label, blockIds: [] };
        seen.blockIds.push(block.id);
        skills.set(key, seen);
        byJob.set(entry.job, skills);
      }
      if (entry.needs?.length) {
        const seen = needSeen.get(key) ?? { entry, label, stageId: stage.id, blockIds: [] };
        seen.blockIds.push(block.id);
        needSeen.set(key, seen);
      }
    }
  }

  const issues: SkillJobIssue[] = [];
  for (const [job, skills] of byJob) {
    if (skills.size < 2) continue;
    const names = [...skills.values()].map((s) => `"${s.label}"`);
    const what = table.jobs[job] ?? job;
    issues.push({
      code: "skill_job_conflict",
      severity: "error",
      message: `${names.join(" and ")} both set ${what}. Keep one of them in this workflow.`,
      blockIds: [...skills.values()].flatMap((s) => s.blockIds),
    });
  }
  for (const { entry, label, stageId, blockIds } of needSeen.values()) {
    const why = (entry.needs ?? []).map((n) => table.needs[n] ?? n).join("; it also ");
    issues.push({
      code: "skill_need_unmet",
      severity: "warning",
      stageId,
      message: `"${label}" ${why}.${entry.note ? ` Note: ${entry.note}.` : ""}`,
      blockIds,
    });
  }
  return issues;
}
