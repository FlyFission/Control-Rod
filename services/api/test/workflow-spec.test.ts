import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import type { Caller } from "../src/admin.js";
import type { Db } from "../src/db/index.js";
import { workflowRoutes } from "../src/workflow-routes.js";
import {
  HYBRID_PICKS,
  WORKFLOW_SPEC_VERSION,
  buildCatalog,
  customStageRunRole,
  buildPresetSpec,
  createCustomPackLane,
  diffLaneFromUpstream,
  exportCustomPack,
  importCustomPackJson,
  importSkillsFromRepoUrl,
  inspectSkillsFromRepoUrl,
  mergeLaneUpdate,
  parseSkillFrontmatter,
  parseWorkflowSpec,
  resolveLaneConflict,
  rollbackLane,
  runAgentConflicts,
  serializeWorkflowSpec,
  sha256Hex,
  syncStageSkillsFromLaneUpdate,
  validateWorkflowSpec,
  withCatalogLanes,
  type RepoFetcher,
  type WorkflowLaneSpec,
} from "../src/workflow-spec.js";
import { loadAddonPack } from "../src/workflow.js";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

const scratchDirs: string[] = [];
function makeScratchRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "cr-wfspec-"));
  scratchDirs.push(dir);
  cpSync(join(REPO_ROOT, "packs", "workflows"), join(dir, "packs", "workflows"), { recursive: true });
  cpSync(join(REPO_ROOT, "packs", "nuclear-grade"), join(dir, "packs", "nuclear-grade"), { recursive: true });
  return dir;
}

afterEach(() => {
  for (const d of scratchDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("buildCatalog & buildPresetSpec", () => {
  it("loads built-in workflow and context packs with real commits and SHA-256 digests", () => {
    const catalog = buildCatalog(REPO_ROOT);
    expect(catalog.workflowLanes.map((l) => l.id)).toEqual(["superpowers", "pocock", "agent-skills", "cloudflare-security"]);
    expect(catalog.contextLanes.map((l) => l.id)).toEqual(["light", "nuclear-grade"]);

    const sp = catalog.workflowLanes.find((l) => l.id === "superpowers")!;
    expect(sp.packError).toBeNull();
    expect(sp.source.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(sp.source.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(sp.nativeSkills.length).toBeGreaterThan(0);

    const nuc = catalog.contextLanes.find((l) => l.id === "nuclear-grade")!;
    expect(nuc.packError).toBeNull();
    expect(nuc.nuclearRequired).toBe(true);
    expect(nuc.source.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(nuc.nativeSkills.some((s) => s.skill === "proving-claims")).toBe(true);
  });

  it("builds a 6-stage preset spec and round-trips losslessly through serialize/parse", () => {
    const catalog = buildCatalog(REPO_ROOT);
    const spec = buildPresetSpec("pocock-superpowers", "nuclear", catalog, "every-step");

    expect(spec.schema_version).toBe(WORKFLOW_SPEC_VERSION);
    expect(spec.stages.map((s) => s.id)).toEqual(["brainstorm", "plan", "author", "check", "review", "ship"]);
    expect(spec.stages.find((s) => s.id === "check")?.isBlindChecker).toBe(true);
    expect(spec.stages.find((s) => s.id === "check")?.allowFallback).toBe(false);
    expect(spec.stages.find((s) => s.id === "review")?.built).toBe(true);
    expect(spec.stages.find((s) => s.id === "ship")?.built).toBe(true);

    // Includes both workflow skills and nuclear-grade skills
    const allBlocks = spec.stages.flatMap((s) => s.skills);
    expect(allBlocks.some((b) => b.packId === "pocock")).toBe(true);
    expect(allBlocks.some((b) => b.packId === "superpowers")).toBe(true);
    expect(allBlocks.some((b) => b.packId === "nuclear-grade")).toBe(true);

    const serialized = serializeWorkflowSpec(spec);
    const reparsed = parseWorkflowSpec(serialized);
    expect(reparsed).toEqual(spec);
  });

  it("rejects malformed specs during parseWorkflowSpec", () => {
    expect(() => parseWorkflowSpec("{}")).toThrow(/schema_version/);
    expect(() => parseWorkflowSpec({ schema_version: "2.0.0" })).toThrow(/schema_version/);
    expect(() => parseWorkflowSpec("not-json")).toThrow();
  });
});

describe("validateWorkflowSpec safety & nuclear rules", () => {
  it("rejects blind checker allowFallback: true (ADR 0024)", () => {
    const catalog = buildCatalog(REPO_ROOT);
    const spec = buildPresetSpec("superpowers", "light", catalog);
    const checkStage = spec.stages.find((s) => s.id === "check")!;
    checkStage.allowFallback = true;

    const res = validateWorkflowSpec(spec);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.code === "checker_fallback_forbidden" && e.stageId === "check")).toBe(true);
  });

  it("rejects blind checker resolving to the same vendor/agent as Author (including aliases and council seats)", () => {
    const catalog = buildCatalog(REPO_ROOT);
    const spec = buildPresetSpec("superpowers", "light", catalog);
    const authorStage = spec.stages.find((s) => s.id === "author")!;
    const checkStage = spec.stages.find((s) => s.id === "check")!;

    authorStage.skills[0]!.agent = "anthropic";
    checkStage.skills[0]!.agent = "claude-code";

    const resAlias = validateWorkflowSpec(spec);
    expect(resAlias.valid).toBe(false);
    expect(resAlias.errors.some((e) => e.code === "checker_same_as_author")).toBe(true);

    // Different vendors pass
    checkStage.skills.forEach((b) => {
      b.agent = "codex";
    });
    authorStage.skills.forEach((b) => {
      b.agent = "claude";
    });
    expect(validateWorkflowSpec(spec).valid).toBe(true);

    // Council seat collision when skills fall back to council
    authorStage.skills.forEach((b) => {
      b.agent = null;
    });
    checkStage.skills.forEach((b) => {
      b.agent = null;
    });
    const resCouncil = validateWorkflowSpec(spec, { author: "openai", checker: "codex" });
    expect(resCouncil.valid).toBe(false);
    expect(resCouncil.errors.some((e) => e.code === "checker_same_as_author")).toBe(true);
  });

  it("flags modified Nuclear lane as a warning before run", () => {
    const catalog = buildCatalog(REPO_ROOT);
    const spec = buildPresetSpec("superpowers", "nuclear", catalog);
    const nuc = spec.lanes.find((l) => l.id === "nuclear-grade")!;
    nuc.forked = true;
    nuc.skills = nuc.skills.filter((s) => s.skill !== "learning-from-experience");

    const diff = diffLaneFromUpstream(nuc);
    expect(diff.modified).toBe(true);
    expect(diff.removed).toEqual(["learning-from-experience"]);

    const res = validateWorkflowSpec(spec);
    expect(res.valid).toBe(true);
    expect(res.warnings.some((w) => w.code === "nuclear_lane_modified" && w.laneId === "nuclear-grade")).toBe(true);
  });

  it("blocks validation when Nuclear pack is tampered/corrupt and contextDepth is nuclear", () => {
    const dir = makeScratchRepo();
    writeFileSync(join(dir, "packs", "nuclear-grade", "core.md"), "# tampered core card\n");

    const catalog = buildCatalog(dir);
    const nuc = catalog.contextLanes.find((l) => l.id === "nuclear-grade")!;
    expect(nuc.packError).toMatch(/does not match its manifest digest/);

    const spec = buildPresetSpec("superpowers", "nuclear", catalog);
    const res = validateWorkflowSpec(spec);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.code === "nuclear_pack_load_failed")).toBe(true);
  });
});

describe("3-way lane update merge, conflict resolution & rollback", () => {
  function sampleLane(forked: boolean): WorkflowLaneSpec {
    const native = [
      { skill: "alpha", label: "Alpha", defaultStage: "brainstorm", digest: "sha256:a1" },
      { skill: "beta", label: "Beta", defaultStage: "author", digest: "sha256:b1" },
      { skill: "gamma", label: "Gamma", defaultStage: "check", digest: "sha256:c1" },
    ];
    return {
      id: "sample",
      name: "Sample Pack",
      kind: "workflow",
      enabled: true,
      source: { type: "builtin", commit: "111111111111", digest: "sha256:v1", license: "MIT" },
      forked,
      updatePolicy: forked ? "freeze" : "auto",
      nativeSkills: native.map((x) => ({ ...x })),
      skills: native.map((x) => ({ ...x })),
      versions: [],
      pendingConflict: null,
    };
  }

  it("auto-updates an untouched lane cleanly and snapshots the previous version for rollback", () => {
    const lane = sampleLane(false);
    const upstream = {
      commit: "222222222222",
      digest: "sha256:v2",
      skills: [
        { skill: "alpha", label: "Alpha", defaultStage: "brainstorm", digest: "sha256:a2" },
        { skill: "beta", label: "Beta", defaultStage: "author", digest: "sha256:b1" },
        { skill: "delta", label: "Delta", defaultStage: "plan", digest: "sha256:d1" },
      ],
    };

    const res = mergeLaneUpdate(lane, upstream);
    expect(res.status).toBe("updated");
    expect(res.lane.source.commit).toBe("222222222222");
    expect(res.lane.skills.map((s) => s.skill)).toEqual(["alpha", "beta", "delta"]);
    expect(res.lane.versions).toHaveLength(1);
    expect(res.lane.versions[0]!.commit).toBe("111111111111");

    // Rollback restores v1
    const rolled = rollbackLane(res.lane, 1);
    expect(rolled.source.commit).toBe("111111111111");
    expect(rolled.skills.map((s) => s.skill)).toEqual(["alpha", "beta", "gamma"]);
    expect(rolled.versions).toHaveLength(2);
  });

  it("3-way merges non-conflicting changes on a forked lane without losing local edits", () => {
    const lane = sampleLane(true);
    // User moves alpha to plan and adds a custom skill locally
    lane.skills[0]!.defaultStage = "plan";
    lane.skills.push({ skill: "local-only", label: "Local Only", defaultStage: "author", digest: "sha256:l1" });

    // Upstream updates beta's digest and adds delta
    const upstream = {
      commit: "222222222222",
      digest: "sha256:v2",
      skills: [
        { skill: "alpha", label: "Alpha", defaultStage: "brainstorm", digest: "sha256:a1" },
        { skill: "beta", label: "Beta", defaultStage: "author", digest: "sha256:b2" },
        { skill: "gamma", label: "Gamma", defaultStage: "check", digest: "sha256:c1" },
        { skill: "delta", label: "Delta", defaultStage: "plan", digest: "sha256:d1" },
      ],
    };

    const res = mergeLaneUpdate(lane, upstream);
    expect(res.status).toBe("updated");
    expect(res.lane.skills.find((s) => s.skill === "alpha")?.defaultStage).toBe("plan");
    expect(res.lane.skills.find((s) => s.skill === "beta")?.digest).toBe("sha256:b2");
    expect(res.lane.skills.some((s) => s.skill === "delta")).toBe(true);
    expect(res.lane.skills.some((s) => s.skill === "local-only")).toBe(true);
    expect(res.lane.versions).toHaveLength(1);
  });

  it("pauses on conflict for a forked lane without overwriting user edits, then resolves cleanly", () => {
    const lane = sampleLane(true);
    // User reassigns alpha to author and edits gamma
    lane.skills[0]!.defaultStage = "author";
    lane.skills[2]!.agent = "codex";

    // Upstream modifies alpha AND removes gamma
    const upstream = {
      commit: "333333333333",
      digest: "sha256:v3",
      skills: [
        { skill: "alpha", label: "Alpha v3", defaultStage: "plan", digest: "sha256:a3" },
        { skill: "beta", label: "Beta", defaultStage: "author", digest: "sha256:b1" },
      ],
    };

    const res = mergeLaneUpdate(lane, upstream);
    expect(res.status).toBe("conflict_paused");
    if (res.status !== "conflict_paused") throw new Error("expected conflict_paused");

    // User edits are NOT overwritten while paused
    expect(res.lane.source.commit).toBe("111111111111");
    expect(res.lane.skills[0]!.defaultStage).toBe("author");
    expect(res.lane.pendingConflict).not.toBeNull();
    expect(res.conflicts.map((c) => `${c.skill}:${c.reason}`).sort()).toEqual([
      "alpha:modified-both",
      "gamma:removed-upstream-edited-locally",
    ]);

    // Resolve: keep upstream for alpha, keep mine for gamma
    const resolved = resolveLaneConflict(res.lane, { alpha: "upstream", gamma: "mine" });
    expect(resolved.pendingConflict).toBeNull();
    expect(resolved.source.commit).toBe("333333333333");
    expect(resolved.skills.find((s) => s.skill === "alpha")?.defaultStage).toBe("plan");
    expect(resolved.skills.find((s) => s.skill === "gamma")?.agent).toBe("codex");
    expect(resolved.versions).toHaveLength(1);
  });
});

describe("custom packs & upstream repo URL import", () => {
  it("creates blank and cloned custom packs and round-trips export/import JSON", () => {
    const catalog = buildCatalog(REPO_ROOT);
    const sp = catalog.workflowLanes.find((l) => l.id === "superpowers")!;

    const blank = createCustomPackLane({ id: "team-qa", name: "Team QA" });
    expect(blank.kind).toBe("custom");
    expect(blank.skills).toEqual([]);

    const cloned = createCustomPackLane({ id: "my-superpowers", name: "My Superpowers", fromLane: sp });
    expect(cloned.skills).toEqual(sp.skills);

    const exported = exportCustomPack(cloned);
    const imported = importCustomPackJson(JSON.stringify(exported));
    expect(imported.id).toBe("my-superpowers");
    expect(imported.source.type).toBe("file");
    expect(imported.skills).toEqual(cloned.skills);
  });

  it("imports skills from a GitHub repo URL via injectable fetcher", async () => {
    const mockFetcher: RepoFetcher = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        sha: "abcdef1234567890abcdef1234567890abcdef12",
        tree: [
          { path: "skills/brainstorming/SKILL.md", type: "blob", sha: "111" },
          { path: "skills/code-review/SKILL.md", type: "blob", sha: "222" },
          { path: "README.md", type: "blob", sha: "333" },
        ],
      }),
      text: async () => "",
    });

    const lane = await importSkillsFromRepoUrl("https://github.com/acme/agent-skills", mockFetcher);
    expect(lane.id).toBe("acme-agent-skills");
    expect(lane.forked).toBe(false);
    expect(lane.updatePolicy).toBe("auto");
    expect(lane.source.type).toBe("git-url");
    expect(lane.skills.map((s) => s.skill)).toEqual(["brainstorming", "code-review"]);
    expect(lane.skills[0]!.defaultStage).toBe("brainstorm");
    expect(lane.skills[1]!.defaultStage).toBe("check");
    expect(lane.source.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("rejects non-HTTPS, localhost, private IP, and path-traversal URLs", async () => {
    const neverFetch: RepoFetcher = async () => {
      throw new Error("fetcher should not be called");
    };
    for (const bad of [
      "http://github.com/acme/skills",
      "file:///etc/passwd",
      "https://localhost/acme/skills",
      "https://127.0.0.1/acme/skills",
      "https://10.0.0.5/acme/skills",
      "https://192.168.1.1/acme/skills",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/acme/skills",
      "https://github.com/acme/../secret",
      "https://github.com/acme/%2e%2e/secret",
    ]) {
      await expect(importSkillsFromRepoUrl(bad, neverFetch), bad).rejects.toThrow();
    }
  });

  it("blocks redirect responses to private hosts and rejects path-traversal slugs in specs/manifests", async () => {
    const redirectFetcher: RepoFetcher = async (_url, init) => {
      expect(init?.redirect).toBe("error");
      return {
        ok: true,
        status: 200,
        url: "http://169.254.169.254/latest/meta-data",
        json: async () => ({ skills: [{ skill: "ok" }] }),
        text: async () => "",
      };
    };
    await expect(importSkillsFromRepoUrl("https://example.com/skills.json", redirectFetcher)).rejects.toThrow(/https/i);

    const traversalManifest: RepoFetcher = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ skills: [{ skill: "../../etc/passwd" }] }),
      text: async () => "",
    });
    await expect(importSkillsFromRepoUrl("https://example.com/skills.json", traversalManifest)).rejects.toThrow(/unsafe/i);

    const catalog = buildCatalog(REPO_ROOT);
    const badSpec = buildPresetSpec("superpowers", "light", catalog);
    badSpec.stages[0]!.skills.push({ id: "bad", packId: "../evil", skill: "x" });
    expect(() => parseWorkflowSpec(badSpec)).toThrow(/unsafe/i);
  });

  it("flags stage-canvas Nuclear removals (with zero false positives on unmodified presets) and syncs stage blocks on auto-update", () => {
    const catalog = buildCatalog(REPO_ROOT);
    const spec = buildPresetSpec("superpowers", "nuclear", catalog);
    // Unmodified Nuclear preset must produce no warnings beyond the helper-script notes on its own skills
    expect(validateWorkflowSpec(spec).warnings.filter((w) => w.code !== "skill_need_unmet")).toEqual([]);
    // Remove a nuclear-grade skill directly from stages without touching nuclearLane.skills
    for (const st of spec.stages) {
      st.skills = st.skills.filter((b) => !(b.packId === "nuclear-grade" && b.skill === "proving-claims"));
    }
    const check = validateWorkflowSpec(spec);
    expect(check.valid).toBe(true);
    expect(check.warnings.some((w) => w.code === "nuclear_lane_modified")).toBe(true);

    // syncStageSkillsFromLaneUpdate propagates new upstream skills and preserves custom agent overrides
    const spLane = spec.lanes.find((l) => l.id === "superpowers")!;
    spec.stages.find((s) => s.id === "author")!.skills[0]!.agent = "claude";
    const updated = mergeLaneUpdate(spLane, {
      commit: "999999999999",
      digest: "sha256:9999",
      skills: [...spLane.nativeSkills, { skill: "new-skill", label: "New Skill", defaultStage: "plan" }],
    });
    if (updated.status !== "updated") throw new Error("expected updated");
    const syncedStages = syncStageSkillsFromLaneUpdate(spec.stages, updated.lane);
    expect(syncedStages.find((s) => s.id === "plan")?.skills.some((b) => b.skill === "new-skill")).toBe(true);
    expect(syncedStages.find((s) => s.id === "author")?.skills.some((b) => b.agent === "claude")).toBe(true);

    // importCustomPackJson also accepts frontend { pack } envelope
    const fromFrontendEnvelope = importCustomPackJson({
      schema_version: "1.0.0",
      pack: { id: "qa-pack", name: "QA Pack", skills: [{ skill: "smoke-test", defaultStage: "check" }] },
    });
    expect(fromFrontendEnvelope.id).toBe("qa-pack");
    expect(fromFrontendEnvelope.skills[0]?.skill).toBe("smoke-test");
  });
});

describe("review and ship stages", () => {
  it("reads review and ship as built even where an older saved spec recorded them as not built", () => {
    const spec = buildPresetSpec("superpowers", "light", buildCatalog(REPO_ROOT), "every-step");
    const old = JSON.parse(serializeWorkflowSpec(spec)) as { stages: { role: string; built: boolean }[] };
    for (const s of old.stages) if (s.role === "review" || s.role === "ship") s.built = false;
    const parsed = parseWorkflowSpec(JSON.stringify(old));
    expect(parsed.stages.filter((s) => s.role === "review" || s.role === "ship").every((s) => s.built)).toBe(true);
  });
});

describe("custom stages", () => {
  it("join the intake run before the first author stage and the author run after it, never the checker", () => {
    const spec = buildPresetSpec("superpowers", "light", buildCatalog(REPO_ROOT), "every-step");
    const stages = [{ ...spec.stages[0]!, id: "research", role: "custom" as const }, ...spec.stages, { ...spec.stages[0]!, id: "audit", role: "custom" as const }];
    expect(customStageRunRole({ stages }, "research")).toBe("intake");
    expect(customStageRunRole({ stages }, "audit")).toBe("author");
  });
});

describe("which stages a run reads", () => {
  it("gives a custom stage's skills to the intake or author run, in stage order, and never to the checker", async () => {
    const { specStagesForRole } = await import("../src/work.js");
    const spec = buildPresetSpec("superpowers", "light", buildCatalog(REPO_ROOT), "every-step");
    const custom = (id: string) => ({ ...spec.stages[0]!, id, role: "custom" as const, isBlindChecker: true });
    const withCustom = { ...spec, stages: [custom("research"), ...spec.stages, custom("audit")] };
    expect(specStagesForRole(withCustom, "intake").map((s) => s.id)).toEqual(["research", "brainstorm", "plan"]);
    expect(specStagesForRole(withCustom, "author").map((s) => s.id)).toEqual(["author", "audit"]);
    expect(specStagesForRole(withCustom, "pre-check").map((s) => s.id)).toEqual(["check"]);
  });
});

describe("skill conflicts (packs/workflows/skill-jobs.json)", () => {
  const council = { author: "claude", checker: "codex", intake: "claude" };

  it("builds every shipped preset with one skill per job", () => {
    const catalog = buildCatalog(REPO_ROOT);
    for (const preset of ["superpowers", "pocock", "pocock-superpowers"] as const) {
      const spec = buildPresetSpec(preset, "light", catalog);
      const conflicts = validateWorkflowSpec(spec, council).errors.filter((e) => e.code === "skill_job_conflict");
      expect(conflicts, preset).toEqual([]);
    }
  });

  it("keeps the hybrid preset's picks in step with the hybrid pack's own map", () => {
    const hybrid = JSON.parse(readFileSync(join(REPO_ROOT, "packs/workflows/pocock-superpowers/workflow.json"), "utf8")) as {
      stages: Record<string, { skills: string[] }>;
    };
    const want: Record<string, Set<string>> = {};
    for (const st of Object.values(hybrid.stages)) {
      for (const ref of st.skills) {
        const [pack, skill] = ref.split(":") as [string, string];
        (want[pack] ??= new Set()).add(skill);
      }
    }
    expect(Object.keys(HYBRID_PICKS).sort()).toEqual(Object.keys(want).sort());
    for (const [pack, skills] of Object.entries(HYBRID_PICKS)) expect([...skills].sort(), pack).toEqual([...want[pack]!].sort());

    const spec = buildPresetSpec("pocock-superpowers", "light", buildCatalog(REPO_ROOT));
    const tdd = spec.stages.flatMap((s) => s.skills).filter((b) => b.skill === "tdd" || b.skill === "test-driven-development");
    expect(tdd.map((b) => `${b.packId}:${b.skill}`)).toEqual(["pocock:tdd"]);
  });

  it("refuses two test-first rules in one workflow, even across stages and from an imported lane", () => {
    const spec = buildPresetSpec("superpowers", "light", buildCatalog(REPO_ROOT));
    const check = spec.stages.find((s) => s.id === "check")!;
    check.skills.push({ id: "check:addy:tdd", packId: "addyosmani-agent-skills", skill: "test-driven-development" });
    const result = validateWorkflowSpec(spec, council);
    const conflict = result.errors.find((e) => e.code === "skill_job_conflict");
    expect(result.valid).toBe(false);
    expect(conflict?.message).toMatch(/both set the test-first rule/);
  });

  it("matches an imported lane by its upstream URL when its id differs", () => {
    const spec = buildPresetSpec("pocock", "light", buildCatalog(REPO_ROOT));
    spec.lanes.push({
      id: "my-addy",
      name: "Addy",
      kind: "workflow",
      enabled: true,
      source: { type: "git-url", url: "https://github.com/addyosmani/agent-skills.git", commit: "x", digest: "y" },
      forked: false,
      updatePolicy: "freeze",
      nativeSkills: [],
      skills: [],
      versions: [],
    });
    spec.stages.find((s) => s.id === "check")!.skills.push({ id: "b1", packId: "my-addy", skill: "code-review-and-quality" });
    const conflict = validateWorkflowSpec(spec, council).errors.find((e) => e.code === "skill_job_conflict");
    expect(conflict?.message).toMatch(/review format/);
  });

  it("lets add-ons layer on and only warns about needs a run cannot meet", () => {
    const spec = buildPresetSpec("superpowers", "light", buildCatalog(REPO_ROOT));
    const author = spec.stages.find((s) => s.id === "author")!;
    const check = spec.stages.find((s) => s.id === "check")!;
    author.skills.push({ id: "a1", packId: "addyosmani-agent-skills", skill: "security-and-hardening" });
    check.skills.push({ id: "c1", packId: "cloudflare-security-audit-skill", skill: "security-audit" });
    const result = validateWorkflowSpec(spec, council);
    expect(result.errors.filter((e) => e.code === "skill_job_conflict")).toEqual([]);
    // Only the added blocks matter here; the preset's own helper-script warnings are checked below.
    const needs = result.warnings.filter((w) => w.code === "skill_need_unmet" && ["a1", "c1"].includes(w.blockId ?? ""));
    expect(needs.map((w) => w.blockId)).toEqual(["c1"]);
    expect(needs[0]?.message).toMatch(/sub-agents/);
  });

  it("warns that skills point at helper scripts the pack does not ship", () => {
    const flagged: [preset: "superpowers" | "pocock", packId: string, skill: string, script: string][] = [
      ["superpowers", "addyosmani-agent-skills", "idea-refine", "idea-refine.sh"],
      ["superpowers", "addyosmani-agent-skills", "accessibility-engineering", "audit-a11y.sh"],
      ["superpowers", "addyosmani-agent-skills", "constraint-driven-development", "quality-gate.mjs"],
      ["superpowers", "cloudflare-security-audit-skill", "security-audit", "validate-findings.cjs"],
      ["superpowers", "superpowers", "brainstorming", "start-server.sh"],
      ["superpowers", "superpowers", "subagent-driven-development", "review-package"],
      ["superpowers", "superpowers", "executing-plans", "task-start"],
      ["superpowers", "superpowers", "systematic-debugging", "find-polluter.sh"],
      ["pocock", "pocock", "diagnosing-bugs", "hitl-loop.template.sh"],
      ["pocock", "pocock", "wizard", "template.sh"],
    ];
    for (const preset of ["superpowers", "pocock"] as const) {
      const spec = buildPresetSpec(preset, "light", buildCatalog(REPO_ROOT));
      const author = spec.stages.find((s) => s.id === "author")!;
      const mine = flagged.map((f, i) => ({ f, i })).filter(({ f }) => f[0] === preset);
      mine.forEach(({ f: [, packId, skill], i }) => author.skills.push({ id: `n${i}`, packId, skill }));
      const warnings = validateWorkflowSpec(spec, council).warnings.filter((w) => w.code === "skill_need_unmet");
      for (const { f: [, , skill, script] } of mine) {
        // One warning per skill, on its first block, so a skill the preset already places is matched by its text.
        const w = warnings.find((x) => x.message.includes(script));
        expect(w, `${skill} warns`).toBeDefined();
        expect(w?.message, script).toMatch(/does not ship/);
        expect(w?.message, script).toContain(script);
      }
    }
  });

  it("flags every skill whose Markdown names a helper script, and leaves the examples alone", () => {
    const table = JSON.parse(readFileSync(join(REPO_ROOT, "packs/workflows/skill-jobs.json"), "utf8")) as {
      packs: Record<string, { skills: Record<string, { needs?: string[]; note?: string }> }>;
    };
    const flaggedSkills = (pack: string) =>
      Object.entries(table.packs[pack]!.skills)
        .filter(([, e]) => e.needs?.includes("scripts-not-shipped"))
        .map(([skill, e]) => {
          expect(e.note, `${pack}:${skill} names the missing files`).toBeTruthy();
          return skill;
        })
        .sort();
    expect(flaggedSkills("superpowers")).toEqual([
      "brainstorming",
      "executing-plans",
      "subagent-driven-development",
      "systematic-debugging",
    ]);
    expect(flaggedSkills("pocock")).toEqual(["diagnosing-bugs", "wizard"]);
    // Their code samples and file names (writing-plans, diagnosing-superpowers) are inline examples, not helpers.
    for (const skill of ["writing-plans", "diagnosing-superpowers", "test-driven-development"]) {
      expect(table.packs["superpowers"]!.skills[skill]?.needs ?? [], skill).not.toContain("scripts-not-shipped");
    }
  });

  it("ignores skills parked in Review or Ship, which never run", () => {
    const spec = buildPresetSpec("superpowers", "light", buildCatalog(REPO_ROOT));
    spec.stages.find((s) => s.id === "ship")!.skills.push({ id: "s1", packId: "pocock", skill: "tdd" });
    expect(validateWorkflowSpec(spec, council).errors.filter((e) => e.code === "skill_job_conflict")).toEqual([]);
  });

  it("names a known job and need for every entry in the table", () => {
    const table = JSON.parse(readFileSync(join(REPO_ROOT, "packs/workflows/skill-jobs.json"), "utf8")) as {
      jobs: Record<string, string>;
      needs: Record<string, string>;
      packs: Record<string, { skills: Record<string, { job?: string; needs?: string[] }> }>;
    };
    for (const [pack, p] of Object.entries(table.packs)) {
      for (const [skill, e] of Object.entries(p.skills)) {
        if (e.job) expect(table.jobs[e.job], `${pack}:${skill} job`).toBeDefined();
        for (const n of e.needs ?? []) expect(table.needs[n], `${pack}:${skill} need ${n}`).toBeDefined();
      }
    }
  });
});

describe("one agent per run", () => {
  it("warns on a later skill in the same run that names another agent", () => {
    const spec = buildPresetSpec("pocock-superpowers", "light", buildCatalog(REPO_ROOT), "every-step");
    const author = spec.stages.filter((st) => st.role === "author").flatMap((st) => st.skills);
    const check = spec.stages.filter((st) => st.role === "pre-check" || st.isBlindChecker).flatMap((st) => st.skills);
    author[0]!.agent = "codex";
    author[1]!.agent = "codex";
    check[0]!.agent = "claude";
    expect(runAgentConflicts(spec)).toEqual([]);
    author[1]!.agent = "grok";
    const issues = runAgentConflicts(spec);
    expect(issues.map((i) => [i.code, i.blockId])).toEqual([["run_agent_conflict", author[1]!.id]]);
    expect(issues[0]!.message).toContain('earlier choice was "codex"');
    expect(validateWorkflowSpec(spec).warnings.some((w) => w.code === "run_agent_conflict")).toBe(true);
  });
});

describe("parseSkillFrontmatter & inspectSkillsFromRepoUrl", () => {
  it("parses YAML frontmatter fields including quoted and multiline scalars", () => {
    const md = [
      "\uFEFF---",
      "# Skill metadata",
      "name: security-audit",
      'title: "Security Audit: Deep Check"',
      "description: >",
      "  Inspects diffs for injection,",
      "  SSRF, and privilege escalation.",
      "stage: check",
      "license: 'Apache-2.0'",
      "---",
      "",
      "# Security Audit",
    ].join("\r\n");

    expect(parseSkillFrontmatter(md)).toEqual({
      name: "security-audit",
      title: "Security Audit: Deep Check",
      description: "Inspects diffs for injection, SSRF, and privilege escalation.",
      stage: "check",
      license: "Apache-2.0",
    });

    expect(parseSkillFrontmatter("# Plain markdown without frontmatter\n")).toEqual({});
    expect(parseSkillFrontmatter("---\nname: unclosed\n")).toEqual({});
  });

  it("enriches discovered skills with raw SKILL.md frontmatter and real SHA-256 content digests", async () => {
    const commit = "deadbeef1234567890abcdef1234567890abcdef";
    const grillContent = [
      "---",
      "name: grill-me",
      'title: "Grill Me Hard"',
      "description: Stress-tests design decisions before coding.",
      "stage: plan",
      "license: MIT",
      "---",
      "Ask sharp questions.",
    ].join("\n");
    const reviewContent = [
      "---",
      "name: strict-review",
      "description: Audits pull requests for correctness.",
      "---",
      "Check edge cases.",
    ].join("\n");

    const requestedUrls: string[] = [];
    const mockFetcher: RepoFetcher = async (url, init) => {
      expect(init?.redirect).toBe("error");
      requestedUrls.push(url);
      if (url === "https://api.github.com/repos/acme/custom-skills/git/trees/HEAD?recursive=1") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            sha: commit,
            tree: [
              { path: "skills/grill-me/SKILL.md", type: "blob", sha: "aaa", size: grillContent.length },
              { path: "skills/strict-review/SKILL.md", type: "blob", sha: "bbb", size: reviewContent.length },
              { path: "skills/too-large/SKILL.md", type: "blob", sha: "ccc", size: 100 * 1024 + 1 },
              { path: "README.md", type: "blob", sha: "ddd", size: 42 },
            ],
          }),
          text: async () => "",
        };
      }
      if (url === `https://raw.githubusercontent.com/acme/custom-skills/${commit}/skills/grill-me/SKILL.md`) {
        return { ok: true, status: 200, json: async () => ({}), text: async () => grillContent };
      }
      if (url === `https://raw.githubusercontent.com/acme/custom-skills/${commit}/skills/strict-review/SKILL.md`) {
        return { ok: true, status: 200, json: async () => ({}), text: async () => reviewContent };
      }
      return { ok: false, status: 404, json: async () => ({}), text: async () => "" };
    };

    const preview = await inspectSkillsFromRepoUrl("https://github.com/acme/custom-skills", mockFetcher);
    expect(preview.id).toBe("acme-custom-skills");
    expect(preview.name).toBe("Custom Skills");
    expect(preview.repoUrl).toBe("https://github.com/acme/custom-skills");
    expect(preview.commit).toBe(commit);
    expect(preview.license).toBe("MIT");
    expect(preview.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(preview.skills).toEqual([
      {
        skill: "grill-me",
        label: "Grill Me Hard",
        description: "Stress-tests design decisions before coding.",
        defaultStage: "plan",
        digest: sha256Hex(grillContent),
        license: "MIT",
        sourcePath: "skills/grill-me/SKILL.md",
      },
      {
        skill: "strict-review",
        label: "Strict Review",
        description: "Audits pull requests for correctness.",
        defaultStage: "check",
        digest: sha256Hex(reviewContent),
        sourcePath: "skills/strict-review/SKILL.md",
      },
    ]);
    // Oversized (>100KB) blob was ignored and never fetched
    expect(requestedUrls.some((u) => u.includes("too-large"))).toBe(false);

    // importSkillsFromRepoUrl leverages the same frontmatter enrichment
    const lane = await importSkillsFromRepoUrl("https://github.com/acme/custom-skills", mockFetcher);
    expect(lane.source.license).toBe("MIT");
    expect(lane.skills[0]).toEqual({
      skill: "grill-me",
      label: "Grill Me Hard",
      defaultStage: "plan",
      digest: sha256Hex(grillContent),
    });
  });

  it("gracefully falls back to path/sha metadata when raw fetch fails and caps at 30 skills", async () => {
    const commit = "1111222233334444555566667777888899990000";
    const tree = Array.from({ length: 35 }, (_, idx) => ({
      path: `skills/skill-${String(idx + 1).padStart(2, "0")}/SKILL.md`,
      type: "blob",
      sha: `sha-${idx + 1}`,
      size: 256,
    }));

    const mockFetcher: RepoFetcher = async (url) => {
      if (url.startsWith("https://api.github.com/")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ sha: commit, tree }),
          text: async () => "",
        };
      }
      throw new Error("raw.githubusercontent.com unreachable");
    };

    const preview = await inspectSkillsFromRepoUrl("https://github.com/acme/many-skills", mockFetcher);
    expect(preview.skills).toHaveLength(30);
    expect(preview.skills[0]).toEqual({
      skill: "skill-01",
      label: "Skill 01",
      description: "",
      defaultStage: "author",
      digest: sha256Hex("skills/skill-01/SKILL.md:sha-1"),
      sourcePath: "skills/skill-01/SKILL.md",
    });
  });

  it("POST /v1/workflows/packs/inspect-repo authenticates via getCaller and returns preview without mutating DB", async () => {
    const commit = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const rawMd = "---\nname: tdd-guard\ntitle: TDD Guard\ndescription: Enforces red-green-refactor.\nstage: author\nlicense: MIT\n---\nWrite tests first.";
    const mockFetcher: RepoFetcher = async (url) => {
      if (url.startsWith("https://api.github.com/")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            sha: commit,
            tree: [{ path: "skills/tdd-guard/SKILL.md", type: "blob", sha: "s1", size: rawMd.length }],
          }),
          text: async () => "",
        };
      }
      return { ok: true, status: 200, json: async () => ({}), text: async () => rawMd };
    };

    let callerChecks = 0;
    const stubCaller: Caller = {
      userName: "dev",
      memberId: "mem-1",
      orgId: "org-1",
    };
    const noTouchDb = {
      query: async () => {
        throw new Error("inspect-repo must not query or mutate DB");
      },
    } as unknown as Db;

    const app = Fastify();
    workflowRoutes(
      app,
      noTouchDb,
      REPO_ROOT,
      async () => {
        callerChecks++;
        return stubCaller;
      },
      { fetcher: mockFetcher },
    );

    try {
      const res = await app.inject({
        method: "POST",
        url: "/v1/workflows/packs/inspect-repo",
        payload: { url: "https://github.com/acme/tdd-pack" },
      });
      expect(res.statusCode).toBe(200);
      expect(callerChecks).toBe(1);
      const body = res.json() as { ok: boolean; preview: { id: string; commit: string; skills: { skill: string; digest: string; description: string }[] } };
      expect(body.ok).toBe(true);
      expect(body.preview.id).toBe("acme-tdd-pack");
      expect(body.preview.commit).toBe(commit);
      expect(body.preview.skills[0]?.skill).toBe("tdd-guard");
      expect(body.preview.skills[0]?.digest).toBe(sha256Hex(rawMd));
      expect(body.preview.skills[0]?.description).toBe("Enforces red-green-refactor.");

      const badUrl = await app.inject({
        method: "POST",
        url: "/v1/workflows/packs/inspect-repo",
        payload: { url: "http://127.0.0.1/private" },
      });
      expect(badUrl.statusCode).toBe(400);
      expect(badUrl.json().code).toBe("repo-inspect-failed");

      const emptyUrl = await app.inject({
        method: "POST",
        url: "/v1/workflows/packs/inspect-repo",
        payload: {},
      });
      expect(emptyUrl.statusCode).toBe(400);
      expect(emptyUrl.json().code).toBe("invalid-url");
    } finally {
      await app.close();
    }
  });
});

describe("add-on packs (agent-skills, cloudflare-security)", () => {
  it("offers each as a switched-off lane of verified skills that no preset places", () => {
    const catalog = buildCatalog(REPO_ROOT);
    for (const id of ["agent-skills", "cloudflare-security"]) {
      const lane = catalog.workflowLanes.find((l) => l.id === id)!;
      expect(lane.packError, id).toBeNull();
      expect(lane.enabled).toBe(false);
      expect(lane.source.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(lane.source.license).toBe("MIT");
    }
    const addy = catalog.workflowLanes.find((l) => l.id === "agent-skills")!;
    expect(addy.skills.find((e) => e.skill === "security-and-hardening")?.defaultStage).toBe("author");
    const cf = catalog.workflowLanes.find((l) => l.id === "cloudflare-security")!;
    expect(cf.skills.map((e) => [e.skill, e.defaultStage])).toEqual([["security-audit", "check"]]);
    for (const preset of ["superpowers", "pocock", "pocock-superpowers"] as const) {
      const blocks = buildPresetSpec(preset, "light", catalog).stages.flatMap((s) => s.skills);
      expect(blocks.some((b) => b.packId === "agent-skills" || b.packId === "cloudflare-security"), preset).toBe(false);
    }
  });

  it("ships Markdown only, each file checked against its manifest digest", () => {
    const pack = loadAddonPack(join(REPO_ROOT, "packs", "workflows"), "cloudflare-security")!;
    const names = pack.skills["security-audit"]!.map((f) => f.name);
    expect(names).toContain("SKILL.md");
    expect(names.every((n) => n.endsWith(".md"))).toBe(true);

    const scratch = makeScratchRepo();
    writeFileSync(join(scratch, "packs/workflows/cloudflare-security/reference/security-audit/SKILL.md"), "tampered\n");
    expect(() => loadAddonPack(join(scratch, "packs", "workflows"), "cloudflare-security")).toThrow(/manifest digest/);
    expect(buildCatalog(scratch).workflowLanes.find((l) => l.id === "cloudflare-security")?.packError).toMatch(/manifest digest/);
  });

  it("offers lanes a saved spec predates without touching its stages", () => {
    const catalog = buildCatalog(REPO_ROOT);
    const saved = buildPresetSpec("superpowers", "light", catalog);
    saved.lanes = saved.lanes.filter((l) => l.id !== "agent-skills" && l.id !== "cloudflare-security");
    const offered = withCatalogLanes(saved, catalog);
    expect(offered.lanes.filter((l) => l.id === "agent-skills" || l.id === "cloudflare-security").map((l) => l.enabled)).toEqual([false, false]);
    expect(offered.stages).toEqual(saved.stages);
    expect(withCatalogLanes(offered, catalog)).toBe(offered);
  });

  describe("refreshes built-in add-on lanes already in a saved spec", () => {
    const CF = "cloudflare-security";
    const saved = () => {
      const catalog = buildCatalog(REPO_ROOT);
      const spec = buildPresetSpec("superpowers", "light", catalog);
      const lane = spec.lanes.find((l) => l.id === CF)!;
      lane.enabled = true;
      // The user dragged the audit onto Check.
      spec.stages.find((s) => s.id === "check")!.skills.push({ id: "check:cf:security-audit", packId: CF, skill: "security-audit" });
      return { catalog, spec };
    };

    it("refreshes a stale digest and skill list, keeping stage placements and the enabled flag", () => {
      const { catalog, spec } = saved();
      const fresh = catalog.workflowLanes.find((l) => l.id === CF)!;
      const lane = spec.lanes.find((l) => l.id === CF)!;
      lane.source = { ...lane.source, digest: "sha256:" + "0".repeat(64), commit: "old" };
      lane.nativeSkills = lane.nativeSkills.map((e) => ({ ...e, digest: "sha256:stale" }));
      lane.skills = lane.skills.map((e) => ({ ...e, digest: "sha256:stale" }));
      const out = withCatalogLanes(spec, catalog);
      const got = out.lanes.find((l) => l.id === CF)!;
      expect(got.source.digest).toBe(fresh.source.digest);
      expect(got.source.commit).toBe(fresh.source.commit);
      expect(got.nativeSkills).toEqual(fresh.nativeSkills);
      expect(got.skills).toEqual(fresh.skills);
      expect(got.enabled).toBe(true);
      expect(out.stages).toEqual(spec.stages);
      expect(out.stages.find((s) => s.id === "check")!.skills.map((b) => b.skill)).toContain("security-audit");
      expect(withCatalogLanes(out, catalog)).toBe(out);
    });

    it("shows a pack error that appears after the spec was saved, and clears it when the pack is good again", () => {
      const { catalog, spec } = saved();
      const scratch = makeScratchRepo();
      writeFileSync(join(scratch, `packs/workflows/${CF}/reference/security-audit/SKILL.md`), "tampered\n");
      const broken = withCatalogLanes(spec, buildCatalog(scratch));
      const lane = broken.lanes.find((l) => l.id === CF)!;
      expect(lane.packError).toMatch(/manifest digest/);
      expect(lane.source.digest).not.toBe(spec.lanes.find((l) => l.id === CF)!.source.digest);
      expect(lane.skills.map((e) => e.skill)).toContain("security-audit");
      expect(broken.stages).toEqual(spec.stages);
      expect(withCatalogLanes(broken, catalog).lanes.find((l) => l.id === CF)!.packError).toBeNull();
    });

    it("shows a pack error when the pack was removed from the catalog", () => {
      const { spec } = saved();
      const scratch = makeScratchRepo();
      rmSync(join(scratch, "packs/workflows", CF), { recursive: true, force: true });
      const lane = withCatalogLanes(spec, buildCatalog(scratch)).lanes.find((l) => l.id === CF)!;
      expect(lane.packError).toMatch(/not installed/);
      expect(lane.enabled).toBe(true);
    });

    it("leaves a forked lane alone", () => {
      const { catalog, spec } = saved();
      const lane = spec.lanes.find((l) => l.id === CF)!;
      lane.forked = true;
      lane.source = { ...lane.source, digest: "sha256:" + "1".repeat(64) };
      expect(withCatalogLanes(spec, catalog)).toBe(spec);
    });
  });
});

describe("an agent given to a whole stage", () => {
  it("is parsed, kept, and decides the run and the blind check like a skill's own agent", async () => {
    const { specStageAgent } = await import("../src/work.js");
    const catalog = buildCatalog(REPO_ROOT);
    const spec = buildPresetSpec("superpowers", "light", catalog);
    const check = spec.stages.find((s) => s.id === "check")!;
    const author = spec.stages.find((s) => s.id === "author")!;
    check.agent = "grok";
    check.skills.forEach((b) => (b.agent = null));
    author.agent = "codex";
    const round = parseWorkflowSpec(serializeWorkflowSpec(spec));
    expect(round.stages.find((s) => s.id === "check")!.agent).toBe("grok");
    expect(specStageAgent(round, "pre-check")).toBe("grok");
    expect(specStageAgent(round, "author")).toBe("codex");
    // A skill's own agent still wins over its stage's.
    round.stages.find((s) => s.id === "author")!.skills[0]!.agent = "claude";
    expect(specStageAgent(round, "author")).toBe("claude");

    round.stages.find((s) => s.id === "author")!.skills[0]!.agent = null;
    round.stages.find((s) => s.id === "check")!.agent = "openai";
    expect(validateWorkflowSpec(round).errors.some((e) => e.code === "checker_same_as_author")).toBe(true);

    expect(() => parseWorkflowSpec({ ...round, stages: [{ ...round.stages[0]!, agent: 7 }] })).toThrow(/agent must be a string or null/);
  });

  it("splits planning into one run per agent, in stage order", async () => {
    const { specIntakeSteps } = await import("../src/work.js");
    const spec = buildPresetSpec("superpowers", "light", buildCatalog(REPO_ROOT));
    const [brainstorm, plan] = [spec.stages.find((s) => s.id === "brainstorm")!, spec.stages.find((s) => s.id === "plan")!];
    const steps = (seat: string | null) => specIntakeSteps(spec, seat).map((s) => [s.agent, s.stages.map((x) => x.id)]);
    expect(steps("claude")).toEqual([[null, ["brainstorm", "plan"]]]);
    brainstorm.agent = "agy";
    plan.agent = "claude";
    expect(steps("claude")).toEqual([["agy", ["brainstorm"]], ["claude", ["plan"]]]);
    expect(runAgentConflicts(spec)).toEqual([]);
    // The project's pick is an agent too: it splits from another one, and joins its own name.
    plan.agent = null;
    expect(steps("claude")).toEqual([["agy", ["brainstorm"]], [null, ["plan"]]]);
    expect(steps("agy")).toEqual([["agy", ["brainstorm", "plan"]]]);
  });
});

