/**
 * Skill conflicts, the editor's copy of services/api/src/skill-jobs.ts. Both read the same table,
 * packs/workflows/skill-jobs.json: two different skills with the same job in one workflow give the
 * agent two rules for one thing, so a workflow keeps one skill per job. Skills with no job are
 * add-ons. A skill that expects something a run does not give it (sub-agents, a person mid-run,
 * pushing) warns.
 */
import table from "../../../../packs/workflows/skill-jobs.json";

interface SkillJobEntry {
  job?: string;
  needs?: string[];
  note?: string;
}

interface SkillJobPack {
  upstream?: string;
  aliases?: string[];
  skills: Record<string, SkillJobEntry>;
}

export interface SkillJobTable {
  jobs: Record<string, string>;
  needs: Record<string, string>;
  packs: Record<string, SkillJobPack>;
}

export interface SkillJobIssue {
  code: "SKILL_JOB_CONFLICT" | "SKILL_NEED_UNMET";
  severity: "error" | "warning";
  message: string;
  stageId?: string;
  blockIds: string[];
}

interface Stage {
  id: string;
  role: string;
  skills: readonly { id: string; packId: string; skill: string; label?: string }[];
}

interface Lane {
  id: string;
  source?: { url?: string };
}

export const SKILL_JOBS: SkillJobTable = table as SkillJobTable;

const normalUrl = (u: string) => u.trim().toLowerCase().replace(/\.git$/, "").replace(/\/+$/, "");

function packFor(t: SkillJobTable, laneId: string, laneUrl: string | undefined): SkillJobPack | null {
  for (const [id, pack] of Object.entries(t.packs)) {
    if (id === laneId || pack.aliases?.includes(laneId)) return pack;
    if (laneUrl && pack.upstream && normalUrl(pack.upstream) === normalUrl(laneUrl)) return pack;
  }
  return null;
}

const bare = (skill: string) => (skill.includes(":") ? skill.slice(skill.indexOf(":") + 1) : skill);

/** Review and Ship are not agent work, so skills left there never run and cannot conflict. */
const runs = (role: string) => role !== "review" && role !== "ship";

/** The job a skill does, if the table knows it (for labels in the editor). */
export function skillJob(packId: string, skill: string, laneUrl?: string, t: SkillJobTable = SKILL_JOBS): string | null {
  return packFor(t, packId, laneUrl)?.skills[bare(skill)]?.job ?? null;
}

export function skillJobIssues(stages: readonly Stage[], lanes: readonly Lane[], t: SkillJobTable = SKILL_JOBS): SkillJobIssue[] {
  const laneUrl = new Map(lanes.map((l) => [l.id, l.source?.url]));
  const byJob = new Map<string, Map<string, { label: string; blockIds: string[] }>>();
  const needSeen = new Map<string, { entry: SkillJobEntry; label: string; stageId: string; blockIds: string[] }>();

  for (const stage of stages) {
    if (!runs(stage.role)) continue;
    for (const block of stage.skills) {
      const name = bare(block.skill);
      const entry = packFor(t, block.packId, laneUrl.get(block.packId))?.skills[name];
      if (!entry) continue;
      const key = `${block.packId}:${name}`;
      const label = block.label ?? name;
      if (entry.job) {
        const skills = byJob.get(entry.job) ?? new Map<string, { label: string; blockIds: string[] }>();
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
    issues.push({
      code: "SKILL_JOB_CONFLICT",
      severity: "error",
      message: `${names.join(" and ")} both set ${t.jobs[job] ?? job}. Keep one of them in this workflow.`,
      blockIds: [...skills.values()].flatMap((s) => s.blockIds),
    });
  }
  for (const { entry, label, stageId, blockIds } of needSeen.values()) {
    const why = (entry.needs ?? []).map((n) => t.needs[n] ?? n).join("; it also ");
    issues.push({
      code: "SKILL_NEED_UNMET",
      severity: "warning",
      stageId,
      message: `"${label}" ${why}.${entry.note ? ` Note: ${entry.note}.` : ""}`,
      blockIds,
    });
  }
  return issues;
}
