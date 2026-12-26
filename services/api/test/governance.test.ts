import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Harness, ORIGIN, VirtualAuthenticator, signIn, startHarness } from "./harness.js";
import {
  AIBOM_SCHEMA_VERSION,
  GOVERNANCE_RUNTIME_MODES,
  GOVERNANCE_STATUSES,
  GovernanceOntologyError,
  NOT_RECORDED,
  buildPackageAibom,
  checkInstructionPaths,
  computeGovernanceSummary,
  computeOversightHealth,
  evaluateLiveMatrix,
  loadGovernanceOntology,
} from "../src/governance.js";

describe("loadGovernanceOntology", () => {
  it("loads governance/ontology.json with exact SHA-256 digest and 36 CRGO controls", () => {
    const loaded = loadGovernanceOntology();
    const expectedDigest = createHash("sha256").update(readFileSync(loaded.path)).digest("hex");

    expect(loaded.sha256).toBe(expectedDigest);
    expect(loaded.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(loaded.ontology.id).toBe("crgo");
    expect(loaded.ontology.families).toHaveLength(9);
    expect(loaded.ontology.controls).toHaveLength(36);
    expect(loaded.ontology.compliance_disclaimer).toMatch(/not certified|no compliance claim/i);
  });

  it("throws typed GovernanceOntologyError when ontology file is missing", () => {
    const missing = join(tmpdir(), `missing-crgo-${Date.now()}.json`);
    try {
      loadGovernanceOntology(missing);
      expect.unreachable("expected GovernanceOntologyError");
    } catch (err) {
      expect(err).toBeInstanceOf(GovernanceOntologyError);
      expect((err as GovernanceOntologyError).code).toBe("ontology-missing");
      expect((err as GovernanceOntologyError).ontologyPath).toBe(missing);
    }
  });

  it("throws typed GovernanceOntologyError when ontology JSON is malformed or has invalid status", () => {
    const dir = mkdtempSync(join(tmpdir(), "cr-gov-test-"));
    try {
      const badJson = join(dir, "bad.json");
      writeFileSync(badJson, "{ not valid json", "utf8");
      expect(() => loadGovernanceOntology(badJson)).toThrow(GovernanceOntologyError);
      try {
        loadGovernanceOntology(badJson);
      } catch (err) {
        expect((err as GovernanceOntologyError).code).toBe("ontology-invalid");
      }

      const badStatus = join(dir, "bad-status.json");
      writeFileSync(
        badStatus,
        JSON.stringify({
          id: "crgo",
          compliance_disclaimer: "No compliance claim.",
          families: [],
          controls: [{ id: "CR-INV-01", status: "compliant", runtime_mode: "build-fast-sync" }],
        }),
        "utf8",
      );
      try {
        loadGovernanceOntology(badStatus);
        expect.unreachable("expected GovernanceOntologyError");
      } catch (err) {
        expect(err).toBeInstanceOf(GovernanceOntologyError);
        expect((err as GovernanceOntologyError).code).toBe("ontology-invalid");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("computeGovernanceSummary", () => {
  it("computes deterministic counts by status, family, and runtime mode with disclaimer", () => {
    const { ontology } = loadGovernanceOntology();
    const s1 = computeGovernanceSummary(ontology);
    const s2 = computeGovernanceSummary(ontology);

    expect(s1).toEqual(s2);
    expect(s1.totalControls).toBe(36);
    expect(s1.complianceDisclaimer).toBe(ontology.compliance_disclaimer);

    for (const status of GOVERNANCE_STATUSES) {
      expect(s1.byStatus[status]).toBeTypeOf("number");
    }
    const statusTotal = GOVERNANCE_STATUSES.reduce((acc, st) => acc + s1.byStatus[st], 0);
    expect(statusTotal).toBe(36);

    for (const mode of GOVERNANCE_RUNTIME_MODES) {
      expect(s1.byRuntimeMode[mode]).toBeTypeOf("number");
    }
    const modeTotal = GOVERNANCE_RUNTIME_MODES.reduce((acc, m) => acc + s1.byRuntimeMode[m], 0);
    expect(modeTotal).toBe(36);

    const familyTotal = Object.values(s1.byFamily).reduce((acc, f) => acc + f.total, 0);
    expect(familyTotal).toBe(36);
    expect(Object.keys(s1.byFamily)).toHaveLength(9);
    // Verify all 5 states are represented honestly in CRGO v1.0
    expect(s1.byStatus["evidenced-runtime"]).toBeGreaterThan(0);
    expect(s1.byStatus.partial).toBeGreaterThan(0);
    expect(s1.byStatus.gap).toBeGreaterThan(0);
    expect(s1.byStatus["inherited-provider"]).toBeGreaterThan(0);
    expect(s1.byStatus["yours-organizational"]).toBeGreaterThan(0);
  });
});

describe("computeOversightHealth", () => {
  const fixedNow = new Date("2026-12-10T15:00:00.000Z");

  it("returns null rates for empty records (honest screens: unknown is never 0%)", () => {
    const health = computeOversightHealth([], fixedNow);

    expect(health).toEqual({
      totalDecisions: 0,
      humanOverrideCount: 0,
      humanOverrideRate: null,
      blindCheckTotal: 0,
      blindCheckCaughtCount: 0,
      blindCheckCatchRate: null,
      meanDwellSeconds: null,
      dwellSampleCount: 0,
      rubberStampAlert: false,
      rubberStampReason: null,
      breakdown: {
        returned: 0,
        rejected: 0,
        acceptedWithFindings: 0,
        overridden: 0,
      },
      asOf: "2026-12-10T15:00:00.000Z",
    });
  });

  it("computes accurate rates for a healthy mix of decisions and blind pre-checks", () => {
    const health = computeOversightHealth(
      [
        { kind: "accept", reviewDwellMs: 32_000, preCheckVerdict: "pass" },
        { kind: "accept", reviewDwellMs: 28_000, preCheckVerdict: "pass" },
        { kind: "return", returned: true, reviewDwellMs: 45_000, preCheckVerdict: "fail" },
        { kind: "accept-with-findings", acceptedWithFindings: true, reviewDwellMs: 60_000, preCheckVerdict: "fail" },
        { kind: "reject", rejected: true, reviewDwellMs: 25_000, preCheckVerdict: "inconclusive" },
        { kind: "override-independence", overridden: true, reviewDwellMs: 20_000 },
        // Standalone blind check without decision should not inflate totalDecisions
        { kind: "pre-check", preCheckVerdict: "fail" },
      ],
      fixedNow,
    );

    expect(health.totalDecisions).toBe(6);
    expect(health.humanOverrideCount).toBe(4);
    expect(health.humanOverrideRate).toBeCloseTo(4 / 6, 6);
    expect(health.blindCheckTotal).toBe(6);
    expect(health.blindCheckCaughtCount).toBe(3);
    expect(health.blindCheckCatchRate).toBeCloseTo(0.5, 6);
    expect(health.meanDwellSeconds).toBe(35);
    expect(health.dwellSampleCount).toBe(6);
    expect(health.rubberStampAlert).toBe(false);
    expect(health.rubberStampReason).toBeNull();
    expect(health.breakdown).toEqual({
      returned: 1,
      rejected: 1,
      acceptedWithFindings: 1,
      overridden: 1,
    });
  });

  it("triggers rubberStampAlert with a plain reason when >= 5 decisions have 0% override/return and fast dwell < 5s", () => {
    const health = computeOversightHealth(
      [
        { kind: "accept", reviewDwellMs: 1_200 },
        { kind: "accept", reviewDwellMs: 1_800 },
        { kind: "accept", reviewDwellMs: 2_000 },
        { kind: "accept", reviewDwellMs: 2_500 },
        { kind: "accept", reviewDwellMs: 1_500 },
      ],
      fixedNow,
    );

    expect(health.totalDecisions).toBe(5);
    expect(health.humanOverrideCount).toBe(0);
    expect(health.humanOverrideRate).toBe(0);
    expect(health.meanDwellSeconds).toBe(1.8);
    expect(health.rubberStampAlert).toBe(true);
    expect(health.rubberStampReason).toContain("5 recorded decisions");
    expect(health.rubberStampReason).toContain("0%");
    expect(health.rubberStampReason).toContain("1.80s");
  });

  it("does NOT trigger rubberStampAlert when dwell is unrecorded, count < 5, dwell >= 5s, or any return/override occurred", () => {
    // 5 decisions with no dwell recorded -> meanDwellSeconds is null -> no alert
    const noDwell = computeOversightHealth(
      Array.from({ length: 5 }, () => ({ kind: "accept", reviewDwellMs: null })),
      fixedNow,
    );
    expect(noDwell.meanDwellSeconds).toBeNull();
    expect(noDwell.rubberStampAlert).toBe(false);

    // 4 fast decisions -> below minimum sample size of 5
    const tooFew = computeOversightHealth(
      Array.from({ length: 4 }, () => ({ kind: "accept", reviewDwellMs: 1_000 })),
      fixedNow,
    );
    expect(tooFew.rubberStampAlert).toBe(false);

    // 5 decisions at exactly 5s dwell -> not < 5s
    const deliberate = computeOversightHealth(
      Array.from({ length: 5 }, () => ({ kind: "accept", reviewDwellMs: 5_000 })),
      fixedNow,
    );
    expect(deliberate.meanDwellSeconds).toBe(5);
    expect(deliberate.rubberStampAlert).toBe(false);

    // 5 fast decisions where 1 was returned -> non-zero human intervention
    const oneReturn = computeOversightHealth(
      [
        { kind: "accept", reviewDwellMs: 1_000 },
        { kind: "accept", reviewDwellMs: 1_000 },
        { kind: "accept", reviewDwellMs: 1_000 },
        { kind: "accept", reviewDwellMs: 1_000 },
        { kind: "return", returned: true, reviewDwellMs: 1_000 },
      ],
      fixedNow,
    );
    expect(oneReturn.humanOverrideCount).toBe(1);
    expect(oneReturn.rubberStampAlert).toBe(false);
  });
});

describe("evaluateLiveMatrix", () => {
  const fixedNow = new Date("2026-12-10T15:30:00.000Z");

  it("never overwrites yours-organizational or inherited-provider controls as runtime-evidenced", () => {
    const { ontology } = loadGovernanceOntology();
    const matrix = evaluateLiveMatrix(
      ontology,
      {
        events: { count: 250, lastAt: "2026-12-10T15:25:00.000Z" },
        chainSeals: { count: 4, lastAt: "2026-12-10T15:20:00.000Z" },
        packages: { count: 12, lastAt: "2026-12-10T15:10:00.000Z" },
        runs: { count: 40, lastAt: "2026-12-10T15:22:00.000Z" },
        attestedRuns: { count: 38, lastAt: "2026-12-10T15:22:00.000Z" },
        daemonSigningKeys: { count: 2, lastAt: "2026-12-10T10:00:00.000Z" },
        sandboxPolicies: { count: 3, lastAt: "2026-12-10T11:00:00.000Z" },
        sandboxedRuns: { count: 35, lastAt: "2026-12-10T15:22:00.000Z" },
        egressFilterEnabled: true,
        egressFilteredRuns: { count: 20, lastAt: "2026-12-10T15:21:00.000Z" },
        blindPreChecks: { count: 18, lastAt: "2026-12-10T15:24:00.000Z" },
        verifications: { count: 18, lastAt: "2026-12-10T15:24:00.000Z" },
        signedDecisions: { count: 15, lastAt: "2026-12-10T15:23:00.000Z" },
        signerQualifications: { count: 3, lastAt: "2026-12-10T09:00:00.000Z" },
        oversightDecisions: { count: 15, lastAt: "2026-12-10T15:23:00.000Z" },
        scramEvents: { count: 1, lastAt: "2026-12-10T12:00:00.000Z" },
        instructionFirewallChecks: { count: 9, lastAt: "2026-12-10T15:15:00.000Z" },
        dataLaneMarkings: { count: 12, lastAt: "2026-12-10T15:10:00.000Z" },
        aibomRecords: { count: 12, lastAt: "2026-12-10T15:26:00.000Z" },
        runtimeProbes: { count: 6, lastAt: "2026-12-10T14:00:00.000Z" },
      },
      fixedNow,
    );

    expect(matrix.controls).toHaveLength(36);
    expect(matrix.asOf).toBe("2026-12-10T15:30:00.000Z");

    const protectedControls = matrix.controls.filter(
      (c) => c.baselineStatus === "yours-organizational" || c.baselineStatus === "inherited-provider",
    );
    expect(protectedControls.length).toBeGreaterThanOrEqual(5);

    for (const c of protectedControls) {
      expect(c.status).toBe(c.baselineStatus);
      expect(c.freshness).toBe("not-applicable");
      expect(c.observedCount).toBeNull();
      expect(c.lastEvidencedAt).toBeNull();
      expect(c.degraded).toBe(false);
    }

    // Check specific evidenced-runtime controls received accurate freshness and counts
    const byId = new Map(matrix.controls.map((c) => [c.id, c]));

    const log01 = byId.get("CR-LOG-01")!;
    expect(log01.status).toBe("evidenced-runtime");
    expect(log01.freshness).toBe("evidenced");
    expect(log01.observedCount).toBe(254);
    expect(log01.lastEvidencedAt).toBe("2026-12-10T15:25:00.000Z");

    const sep01 = byId.get("CR-SEP-01")!;
    expect(sep01.status).toBe("evidenced-runtime");
    expect(sep01.freshness).toBe("evidenced");
    expect(sep01.observedCount).toBe(18);
    expect(sep01.lastEvidencedAt).toBe("2026-12-10T15:24:00.000Z");

    const inc01 = byId.get("CR-INC-01")!;
    expect(inc01.status).toBe("evidenced-runtime");
    expect(inc01.freshness).toBe("evidenced");
    expect(inc01.observedCount).toBe(1);
    expect(inc01.lastEvidencedAt).toBe("2026-12-10T12:00:00.000Z");

    // Partial controls remain partial (never inflated to evidenced-runtime)
    const con01 = byId.get("CR-CON-01")!;
    expect(con01.status).toBe("partial");
    expect(con01.freshness).toBe("partial-observed");
    expect(con01.observedCount).toBe(38);
  });

  it("marks disabled egress filter and active rubber-stamp alert as degraded, and empty signals as not-yet-observed", () => {
    const { ontology } = loadGovernanceOntology();
    const matrix = evaluateLiveMatrix(
      ontology,
      {
        egressFilterEnabled: false,
        oversightDecisions: { count: 6, lastAt: "2026-12-10T15:00:00.000Z" },
        rubberStampAlert: true,
      },
      fixedNow,
    );

    const byId = new Map(matrix.controls.map((c) => [c.id, c]));

    const con03 = byId.get("CR-CON-03")!;
    expect(con03.degraded).toBe(true);
    expect(con03.freshness).toBe("degraded");
    expect(con03.liveEvidenceNote).toMatch(/disabled/i);

    const ovr02 = byId.get("CR-OVR-02")!;
    expect(ovr02.degraded).toBe(true);
    expect(ovr02.freshness).toBe("degraded");
    expect(ovr02.status).toBe("partial");

    const log01 = byId.get("CR-LOG-01")!;
    expect(log01.observedCount).toBe(0);
    expect(log01.lastEvidencedAt).toBeNull();
    expect(log01.freshness).toBe("not-yet-observed");
    expect(matrix.summary.degradedControlCount).toBe(2);
  });
});

describe("checkInstructionPaths", () => {
  it("flags standing instruction files, agent config dirs, MCP configs, hooks, and CI workflows with CR-MEM-01", () => {
    const report = checkInstructionPaths([
      "CLAUDE.md",
      "services/api/AGENTS.md",
      "Claude.Local.md",
      "docs/AGENTS.override.md",
      "GEMINI.md",
      ".claude/settings.json",
      ".codex/config.toml",
      "./.mcp.json",
      "sub\\mcp.json",
      ".github/workflows/release.yml",
      ".github/instructions/coding.md",
      ".agent/rules/policy.md",
      "_agents/skill.md",
      ".grok/config.json",
      ".opencode/settings.json",
      ".git/hooks/pre-commit",
      "agent.md",
      "opencode.json",
      ".gemini/settings.json",
      ".continue/rules/r.md",
      ".github/prompts/fix.prompt.md",
      // Safe paths
      "services/api/src/governance.ts",
      "README.md",
      "src/hooks_helper.ts",
      "docs/architecture.md",
    ]);

    expect(report.controlId).toBe("CR-MEM-01");
    expect(report.checkedCount).toBe(25);
    expect(report.held).toBe(true);
    expect(report.holdings).toHaveLength(21);
    expect(report.allowedPaths).toEqual([
      "services/api/src/governance.ts",
      "README.md",
      "src/hooks_helper.ts",
      "docs/architecture.md",
    ]);

    for (const h of report.holdings) {
      expect(h.controlId).toBe("CR-MEM-01");
      expect(h.action).toBe("hold");
      expect(h.reason).toContain("CR-MEM-01");
    }

    const categories = new Set(report.holdings.map((h) => h.category));
    expect(categories).toEqual(
      new Set(["standing-instruction", "agent-config-dir", "mcp-config", "hooks", "ci-workflow"]),
    );
  });

  it("returns held=false when only ordinary source and documentation paths are checked", () => {
    const report = checkInstructionPaths([
      "services/api/src/app.ts",
      "services/api/test/governance.test.ts",
      "README.md",
    ]);

    expect(report.held).toBe(false);
    expect(report.holdings).toHaveLength(0);
    expect(report.allowedPaths).toHaveLength(3);
  });
});

describe("buildPackageAibom", () => {
  it("checks the paths the change patch touches, not the patch's own name", () => {
    const pkg = { id: "WP-P", revision: 1, status: "accepted", outputs: [{ path: "changes.patch", sha256: "a".repeat(64) }] };
    expect(buildPackageAibom(pkg, []).standing_instruction_check.held).toBe(false);
    const touched = buildPackageAibom({ ...pkg, touchedPaths: ["src/app.ts", ".claude/settings.json"] }, []);
    expect(touched.standing_instruction_check).toMatchObject({ held: true, checkedCount: 2 });
    expect(touched.standing_instruction_check.holdings.map((h) => h.path)).toEqual([".claude/settings.json"]);
  });

  it("builds a deterministic controlrod.aibom.v1 document whose SHA-256 is invariant to run/output ordering", () => {
    const pkgBase = {
      id: "WP-0042",
      revision: 3,
      status: "in-verification",
      title: "Add governance read-only API",
      grade: "material",
      dataLane: "internal",
      discipline: "software",
      workflowPack: "software-change",
      contextProfile: "light",
      briefDigest: "a".repeat(64),
      subjectDigest: "b".repeat(64),
      createdAt: "2026-12-10T12:00:00.000Z",
      updatedAt: "2026-12-10T14:00:00.000Z",
    };

    const runAuthor = {
      id: "run_author_1",
      role: "author",
      round: 1,
      status: "succeeded",
      agentBaseline: "claude-author",
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      runtimeBinarySha256: "1".repeat(64),
      permissionMode: "confined",
      sandboxProfile: "bwrap-ro",
      egressStatus: "filtered",
      privacyMode: "metadata-only",
      attestationVerified: true,
      attestationKeyId: "dk_01",
      startedAt: "2026-12-10T12:05:00.000Z",
      finishedAt: "2026-12-10T12:12:00.000Z",
    };

    const runChecker = {
      id: "run_check_1",
      role: "pre-check",
      round: 1,
      status: "succeeded",
      agentBaseline: "codex-checker",
      provider: "openai",
      model: "gpt-5-codex",
      runtimeBinarySha256: "2".repeat(64),
      permissionMode: "read-only",
      sandboxProfile: "bwrap-checker",
      egressStatus: "filtered",
      privacyMode: "metadata-only",
      attestationVerified: true,
      attestationKeyId: "dk_01",
      startedAt: "2026-12-10T12:13:00.000Z",
      finishedAt: "2026-12-10T12:16:00.000Z",
    };

    const policy = {
      policySetId: "pol_org",
      policySetVersion: 2,
      policyDigest: "c".repeat(64),
      sandboxPolicyId: "sb_default",
      sandboxPolicyVersion: 1,
      sandboxPolicyDigest: "d".repeat(64),
      signingPolicyMode: "passkey-required",
      egressFilter: "enabled",
      dataLane: "internal",
    };

    const aibom1 = buildPackageAibom(
      {
        ...pkgBase,
        outputs: [
          { path: "services/api/src/governance.ts", sha256: "e".repeat(64) },
          { path: "CLAUDE.md", sha256: "f".repeat(64) },
        ],
      },
      [runChecker, runAuthor],
      policy,
    );

    const aibom2 = buildPackageAibom(
      {
        ...pkgBase,
        outputs: [
          { path: "CLAUDE.md", sha256: "f".repeat(64) },
          { path: "services/api/src/governance.ts", sha256: "e".repeat(64) },
        ],
      },
      [runAuthor, runChecker],
      policy,
    );

    expect(aibom1.schema).toBe(AIBOM_SCHEMA_VERSION);
    expect(aibom1.digest.algorithm).toBe("sha256");
    expect(aibom1.digest.value).toMatch(/^[0-9a-f]{64}$/);
    expect(aibom1).toEqual(aibom2);
    expect(aibom1.digest.value).toBe(aibom2.digest.value);

    // Deterministic ordering & CR-MEM-01 standing-instruction check included
    expect(aibom1.runs.map((r) => r.id)).toEqual(["run_author_1", "run_check_1"]);
    expect(aibom1.outputs.map((o) => o.path)).toEqual(["CLAUDE.md", "services/api/src/governance.ts"]);
    expect(aibom1.models).toHaveLength(2);
    expect(aibom1.standing_instruction_check.held).toBe(true);
    expect(aibom1.standing_instruction_check.holdings).toHaveLength(1);
    expect(aibom1.standing_instruction_check.holdings[0]!.path).toBe("CLAUDE.md");

    // Mutating a single field changes the SHA-256 digest
    const mutated = buildPackageAibom({ ...pkgBase, revision: 4 }, [runAuthor, runChecker], policy);
    expect(mutated.digest.value).not.toBe(aibom1.digest.value);
  });

  it("honestly marks unrecorded package, run, and policy fields as 'not-recorded'", () => {
    const aibom = buildPackageAibom(
      { id: "WP-0099", revision: 1, status: "draft" },
      [{ id: "run_bare", role: "author", round: 1, status: "queued" }],
      null,
    );

    expect(aibom.schema).toBe("controlrod.aibom.v1");
    expect(aibom.package.title).toBe(NOT_RECORDED);
    expect(aibom.package.grade).toBe(NOT_RECORDED);
    expect(aibom.package.data_lane).toBe(NOT_RECORDED);
    expect(aibom.package.brief_digest).toBe(NOT_RECORDED);
    expect(aibom.policy.policy_set_id).toBe(NOT_RECORDED);
    expect(aibom.policy.policy_set_version).toBe(NOT_RECORDED);
    expect(aibom.policy.sandbox_policy_digest).toBe(NOT_RECORDED);
    expect(aibom.policy.egress_filter).toBe(NOT_RECORDED);
    expect(aibom.runs[0]!.provider).toBe(NOT_RECORDED);
    expect(aibom.runs[0]!.model).toBe(NOT_RECORDED);
    expect(aibom.runs[0]!.runtime_binary_sha256).toBe(NOT_RECORDED);
    expect(aibom.runs[0]!.sandbox_profile).toBe(NOT_RECORDED);
    expect(aibom.runs[0]!.privacy_mode).toBe(NOT_RECORDED);
    expect(aibom.runs[0]!.attestation_status).toBe(NOT_RECORDED);
    expect(aibom.standing_instruction_check.held).toBe(false);
    expect(aibom.digest.value).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("governance read-only HTTP routes", () => {
  let h: Harness;
  let cookie: string;
  const key = new VirtualAuthenticator();

  beforeAll(async () => {
    h = await startHarness();
    cookie = await signIn(h.app, key);
  }, 120_000);

  afterAll(async () => {
    await h?.stop();
  });

  const authedGet = (url: string) =>
    h.app.inject({ method: "GET", url, headers: { cookie, origin: ORIGIN } });

  it("enforces person session guard on all 4 governance routes", async () => {
    for (const url of [
      "/governance/ontology",
      "/governance/matrix",
      "/governance/oversight",
      "/packages/WP-0001/aibom",
    ]) {
      const unauth = await h.app.inject({ method: "GET", url });
      expect(unauth.statusCode, `${url} without session`).toBe(401);
    }
  });

  it("serves GET /governance/ontology with SHA-256 digest and 36-control summary", async () => {
    const res = await authedGet("/governance/ontology");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(body.ontology.id).toBe("crgo");
    expect(body.summary.totalControls).toBe(36);
    expect(body.summary.complianceDisclaimer).toMatch(/no compliance claim/i);
  });

  it("serves GET /governance/matrix with live Postgres read-only queries and preserves 5-state honesty", async () => {
    const res = await authedGet("/governance/matrix");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.ontologyId).toBe("crgo");
    expect(body.ontologySha256).toMatch(/^[0-9a-f]{64}$/);
    expect(Date.parse(body.asOf)).not.toBeNaN();
    expect(body.controls).toHaveLength(36);
    for (const c of body.controls) {
      if (c.baselineStatus === "yours-organizational" || c.baselineStatus === "inherited-provider") {
        expect(c.status).toBe(c.baselineStatus);
        expect(c.freshness).toBe("not-applicable");
        expect(c.observedCount).toBeNull();
      }
    }
  });

  it("serves GET /governance/oversight with null rates when no decisions exist yet", async () => {
    const res = await authedGet("/governance/oversight");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.totalDecisions).toBe(0);
    expect(body.humanOverrideRate).toBeNull();
    expect(body.blindCheckCatchRate).toBeNull();
    expect(body.meanDwellSeconds).toBeNull();
    expect(body.rubberStampAlert).toBe(false);
    expect(Date.parse(body.asOf)).not.toBeNaN();
  });

  it("serves GET /packages/:id/aibom with 404 for unknown package and deterministic controlrod.aibom.v1 for owned package", async () => {
    const missing = await authedGet("/packages/WP-DOES-NOT-EXIST/aibom");
    expect(missing.statusCode).toBe(404);

    // Seed a package owned by the local organization via admin connection to verify read-only route query
    const orgId = (await h.admin.query<{ id: string }>("select id from organizations limit 1")).rows[0]!.id;
    await h.admin.query(
      `insert into packages (id, revision, status, body)
       values ('WP-AIBOM-1', 1, 'draft', '{"id":"WP-AIBOM-1","title":"AIBOM test package","grade":"general","data_lane":"internal"}'::jsonb)`,
    );
    await h.admin.query(
      `insert into object_owners (object_kind, object_id, org_id)
       values ('package', 'WP-AIBOM-1', $1)
       on conflict (object_kind, object_id) do nothing`,
      [orgId],
    );

    const first = await authedGet("/packages/WP-AIBOM-1/aibom");
    expect(first.statusCode).toBe(200);
    const doc1 = first.json();
    expect(doc1.schema).toBe("controlrod.aibom.v1");
    expect(doc1.package.id).toBe("WP-AIBOM-1");
    expect(doc1.package.revision).toBe(1);
    expect(doc1.package.title).toBe("AIBOM test package");
    expect(doc1.package.data_lane).toBe("internal");
    expect(doc1.digest.algorithm).toBe("sha256");
    expect(doc1.digest.value).toMatch(/^[0-9a-f]{64}$/);

    // Second read must produce the exact same deterministic digest
    const second = await authedGet("/packages/WP-AIBOM-1/aibom");
    expect(second.statusCode).toBe(200);
    expect(second.json().digest.value).toBe(doc1.digest.value);
  });

  it("answers every governance route in the shape spec/governance.tsp declares", async () => {
    // The generated OpenAPI contract is the source of truth (AGENTS.md rule 3); this keeps the routes to it.
    const openapi = JSON.parse(readFileSync(new URL("../../../spec/generated/openapi/openapi.json", import.meta.url), "utf8"));
    const ajv = new Ajv2020({ strict: false, allErrors: true });
    ajv.addSchema({ $id: "openapi.json", components: openapi.components });
    const rewrite = (schema: unknown): unknown =>
      JSON.parse(JSON.stringify(schema).replaceAll('"#/components/', '"openapi.json#/components/'));
    for (const [path, url] of [
      ["/governance/ontology", "/governance/ontology"],
      ["/governance/matrix", "/governance/matrix"],
      ["/governance/oversight", "/governance/oversight"],
      ["/packages/{id}/aibom", "/packages/WP-AIBOM-1/aibom"],
    ] as const) {
      const declared = openapi.paths[path]?.get?.responses?.["200"]?.content?.["application/json"]?.schema;
      expect(declared, `${path} is in the contract`).toBeDefined();
      const res = await authedGet(url);
      expect(res.statusCode, url).toBe(200);
      const validate = ajv.compile(rewrite(declared) as object);
      expect(validate(res.json()), `${url}: ${ajv.errorsText(validate.errors)}`).toBe(true);
      expect(validate({}), `${url}: an empty body must not pass`).toBe(false);
    }
  });
});

