import { describe, expect, it } from "vitest";
import { currentPackage } from "../src/package-read.js";
import { currentCriterionResults, latestAuthorRun, preparationForSubject, subjectOf } from "../src/subject-read.js";
import { preparationForSubject as reexportedPreparationForSubject } from "../src/preparation/release.js";
import { currentCriterionResults as reexportedCurrentCriterionResults } from "../src/preparation/results.js";
import { Refusal } from "../src/refusal.js";
import type { WorkConfig } from "../src/work-types.js";
import {
  CAPTURE_LIMITS,
  captureRequest as reexportedCaptureRequest,
  currentPackage as reexportedCurrentPackage,
  inconclusiveDetail as reexportedInconclusiveDetail,
  latestAuthorRun as reexportedLatestAuthorRun,
  normalizeRunModel as reexportedNormalizeRunModel,
  reviewedCommitSection as reexportedReviewedCommitSection,
  subjectOf as reexportedSubjectOf,
  testsFinding as reexportedTestsFinding,
  testsOf as reexportedTestsOf,
  testsSentence as reexportedTestsSentence,
} from "../src/work.js";
import {
  type TestRun,
  inconclusiveDetail,
  testsFinding,
  testsOf,
  testsSentence,
} from "../src/work/tests-summary.js";
import {
  concreteModel,
  identityOf,
  normalizeRunModel,
  parseCaptureRuntimeTags,
  pickChecker,
  pickRuntime,
  resolveRunEffort,
  resolveRunModel,
  runtimeName,
  sharesRuntime,
} from "../src/work/runtime-selection.js";
import {
  bareSkillName,
  captureRequest,
  findingDetail,
  findingPath,
  megabytes,
  pendingIntake,
  reviewedCommitSection,
  safeName,
} from "../src/work/capture-helpers.js";

describe("work/tests-summary", () => {
  it("formats inconclusiveDetail with and without findings", () => {
    expect(inconclusiveDetail({})).toContain("The checker could not confirm this work. No new agent run was started");
    const longText = `  Line one\n\t${"x".repeat(250)}  `;
    const msg = inconclusiveDetail({ findings: [{ text: "   " }, { text: longText }] });
    expect(msg).toContain("It said: Line one ");
    expect(msg).not.toContain("\n");
    const saidMatch = /It said: (.+?) No new agent run/.exec(msg);
    expect(saidMatch?.[1]?.length).toBe(200);
  });

  it("extracts valid TestRun records via testsOf", () => {
    expect(testsOf(null)).toBeNull();
    expect(testsOf({})).toBeNull();
    expect(testsOf({ tests: { outcome: "unknown" } })).toBeNull();
    const tr: TestRun = { outcome: "passed", command: ["pnpm", "test"], duration_ms: 500 };
    expect(testsOf({ tests: tr })).toEqual(tr);
  });

  it("renders testsSentence for passed, failed, and not-run outcomes", () => {
    expect(testsSentence({ outcome: "passed", command: ["pnpm", "test"], duration_ms: 450 }))
      .toBe("Tests passed (pnpm test, under 1 s).");
    expect(testsSentence({ outcome: "passed", command: ["pytest"], duration_ms: 12_400 }))
      .toBe("Tests passed (pytest, 12 s).");
    expect(testsSentence({ outcome: "passed", command: ["go", "test"], duration_ms: 125_000 }))
      .toBe("Tests passed (go test, 2 min 5 s).");
    expect(testsSentence({ outcome: "failed", command: ["npm", "test"], exit_code: 2, duration_ms: 3_000 }))
      .toBe("Tests failed (npm test exited with status 2 after 3 s).");
    expect(testsSentence({ outcome: "failed", command: ["npm", "test"], duration_ms: 500 }))
      .toBe("Tests failed (npm test exited with an error after under 1 s).");
    expect(testsSentence({ outcome: "not-run", reason: "no test script" }))
      .toBe("Tests did not run: no test script");
    expect(testsSentence({ outcome: "not-run" }))
      .toBe("Tests did not run: no reason was given.");
  });

  it("builds testsFinding and truncates long output_tail evidence", () => {
    const failed = testsFinding({
      outcome: "failed",
      command: ["vitest"],
      exit_code: 1,
      duration_ms: 1_500,
      output_tail: "FAIL src/a.test.ts",
    });
    expect(failed.id).toBe("TESTS");
    expect(failed.severity).toBe("major");
    expect(failed.text).toContain("Make them pass.");
    expect(failed.evidence).toBe("FAIL src/a.test.ts");

    const longTail = "a".repeat(4500);
    const notRun = testsFinding({ outcome: "not-run", reason: "timed out", output_tail: longTail });
    expect(notRun.text).toContain("cannot pass the check on its own.");
    expect(notRun.evidence.startsWith("…")).toBe(true);
    expect(notRun.evidence.length).toBe(3991);
  });
});

describe("work/runtime-selection", () => {
  it("normalizes provider names to daemon runtime names", () => {
    expect(runtimeName("Anthropic")).toBe("claude");
    expect(runtimeName("claude-code")).toBe("claude");
    expect(runtimeName("OpenAI")).toBe("codex");
    expect(runtimeName("antigravity")).toBe("agy");
    expect(runtimeName("gemini-cli")).toBe("agy");
    expect(runtimeName("xai")).toBe("grok");
    expect(runtimeName("custom")).toBe("custom");
    expect(runtimeName(null)).toBe("");
  });

  it("picks author runtime respecting preference and keepFree", () => {
    expect(pickRuntime(["claude", "codex"], "openai")).toBe("codex");
    expect(pickRuntime(["claude", "codex"], "grok", "claude")).toBe("codex");
    expect(pickRuntime(["claude"], undefined, "claude")).toBe("claude");
    expect(pickRuntime([])).toBeNull();
  });

  it("picks checker runtime enforcing independence unless overridden or sameAllowed", () => {
    expect(pickChecker(["claude", "codex"], "claude", false, "openai")).toBe("codex");
    expect(pickChecker(["claude"], "claude", false, "claude", false)).toBeNull();
    expect(pickChecker(["claude"], "claude", false, "claude", true)).toBe("claude");
    expect(pickChecker(["claude"], "claude", true)).toBe("claude");
    expect(pickChecker(["claude", "codex"], "claude", false)).toBe("codex");
  });

  it("derives runtime identity and compares vendor family overlap", () => {
    const id1 = identityOf({ runtime: { provider: "anthropic", model: "sonnet" } }, { reported_model: "claude-sonnet-4-6" });
    const id2 = identityOf({ runtime: { provider: "claude-code", model: "opus" } });
    const id3 = identityOf({ runtime: { provider: "openai" } });
    expect(id1).toEqual({ provider: "claude", model: "claude-sonnet-4-6" });
    expect(id2).toEqual({ provider: "claude", model: "opus" });
    expect(id3).toEqual({ provider: "codex", model: "default" });
    expect(sharesRuntime(id1, id2)).toBe(true);
    expect(sharesRuntime(id1, id3)).toBe(false);
  });

  it("normalizes concrete models and expands known family shorthands", () => {
    expect(concreteModel("default")).toBeUndefined();
    expect(concreteModel("any")).toBeUndefined();
    expect(concreteModel("   ")).toBeUndefined();
    expect(concreteModel("gpt-5.4")).toBe("gpt-5.4");

    expect(normalizeRunModel("claude", "sonnet")).toBe("claude-sonnet-4-6");
    expect(normalizeRunModel("claude", "OPUS")).toBe("claude-opus-4-6");
    expect(normalizeRunModel("claude", "haiku")).toBe("claude-haiku-4-5");
    expect(normalizeRunModel("codex", "codex")).toBe("gpt-5-codex");
    expect(normalizeRunModel("codex", "o3")).toBe("o3");
    expect(normalizeRunModel("claude", "default")).toBeUndefined();
  });

  it("parses capture runtime tags and resolves run model and reasoning effort", () => {
    const parsed = parseCaptureRuntimeTags("[author:claude/sonnet@high] [checker:codex/o3@xhigh]\nFix bug");
    expect(parsed).toEqual({
      author: { ecosystem: "claude", model: "sonnet", reasoning: "high" },
      checker: { ecosystem: "codex", model: "o3", reasoning: "xhigh" },
    });

    // Conflicting tags for the same role are ignored.
    expect(parseCaptureRuntimeTags("[author:claude/sonnet] [author:codex/o3]\nTask")).toEqual({});

    expect(resolveRunModel("claude", parsed.author, "claude", "opus")).toBe("claude-sonnet-4-6");
    expect(resolveRunModel("codex", parsed.author, "codex", "codex")).toBe("gpt-5-codex");
    expect(resolveRunModel("agy", parsed.author, "codex", "codex")).toBeUndefined();

    expect(resolveRunEffort("claude", parsed.author, "claude", "low")).toBe("high");
    expect(resolveRunEffort("codex", parsed.author, "codex", "medium")).toBe("medium");
    expect(resolveRunEffort("codex", undefined, "codex", "off")).toBeUndefined();
  });
});

describe("work/capture-helpers", () => {
  it("normalizes skill names, safe filenames, megabytes, and pendingIntake", () => {
    expect(bareSkillName("pocock:tdd")).toBe("tdd");
    expect(bareSkillName("tdd")).toBe("tdd");

    expect(safeName("dir/sub/report (1).pdf")).toBe("report (1).pdf");
    expect(() => safeName(".hidden")).toThrow(Refusal);
    expect(() => safeName("bad$name.txt")).toThrow(Refusal);

    expect(megabytes(5 * 1024 * 1024)).toBe("5 MB");

    expect(pendingIntake({ disposition: "pending" })).toBe(true);
    expect(pendingIntake({})).toBe(true);
    expect(pendingIntake({ disposition: "answered" })).toBe(false);
    expect(pendingIntake(null)).toBe(false);
  });

  it("sanitizes findingPath and findingDetail", () => {
    expect(findingPath("src/work/capture-helpers.ts")).toBe("src/work/capture-helpers.ts");
    expect(findingPath("src/work/")).toBe("src/work/");
    expect(findingPath("/etc/passwd")).toBeUndefined();
    expect(findingPath("../secret.txt")).toBeUndefined();
    expect(findingPath("a//b.ts")).toBeUndefined();
    expect(findingPath("a\\b.ts")).toBeUndefined();
    expect(findingPath("a\u0007b.ts")).toBeUndefined();

    const detail = findingDetail({
      evidence: "x".repeat(4100),
      location: { path: "src/a.ts", line: 42 },
      scope_paths: ["src/a.ts", "src/a.ts", "../bad.ts", "src/b.ts"],
    });
    expect(detail.evidence.length).toBe(4000);
    expect(detail.location).toEqual({ path: "src/a.ts", line: 42 });
    expect(detail.scope_paths).toEqual(["src/a.ts", "src/b.ts"]);
  });

  it("formats reviewedCommitSection only for valid commit hashes", () => {
    const sha = "a".repeat(40);
    expect(reviewedCommitSection(null)).toBeNull();
    expect(reviewedCommitSection({ head: "not-a-sha" })).toBeNull();
    expect(reviewedCommitSection({ head: sha, repo: "FlyFission/Control-Rod", branch: "main" }))
      .toContain(`commit ${sha} of FlyFission/Control-Rod (branch main)`);
  });

  it("validates captureRequest input and defaults source", () => {
    const mockCfg = {
      root: ".",
      ajv: {
        getSchema: () => Object.assign((_v: unknown) => true, { errors: null }),
      },
    } as unknown as WorkConfig;

    expect(captureRequest(mockCfg, { text: "Build feature" }, false)).toEqual({
      text: "Build feature",
      source: "web",
    });
    expect(captureRequest(mockCfg, { text: "Build feature", source: "voice" }, true)).toEqual({
      text: "Build feature",
      source: "cli",
    });
    expect(() => captureRequest(mockCfg, { text: "   " }, false)).toThrow(Refusal);
    expect(() => captureRequest(mockCfg, { text: "ok", lane: "invalid-lane" }, false)).toThrow(Refusal);
    expect(() => captureRequest(mockCfg, { text: "ok", source: "email" }, false)).toThrow(Refusal);
  });
});

describe("work.ts re-export compatibility", () => {
  it("re-exports all extracted public symbols from work.ts", () => {
    expect(CAPTURE_LIMITS.attachments).toBeGreaterThan(0);
    expect(reexportedCaptureRequest).toBe(captureRequest);
    expect(reexportedCurrentPackage).toBe(currentPackage);
    expect(reexportedInconclusiveDetail).toBe(inconclusiveDetail);
    expect(reexportedLatestAuthorRun).toBe(latestAuthorRun);
    expect(reexportedNormalizeRunModel).toBe(normalizeRunModel);
    expect(reexportedReviewedCommitSection).toBe(reviewedCommitSection);
    expect(reexportedSubjectOf).toBe(subjectOf);
    expect(reexportedTestsFinding).toBe(testsFinding);
    expect(reexportedTestsOf).toBe(testsOf);
    expect(reexportedTestsSentence).toBe(testsSentence);
  });
});

describe("preparation read compatibility", () => {
  it("keeps the release and results modules pointing to the shared reads", () => {
    expect(reexportedPreparationForSubject).toBe(preparationForSubject);
    expect(reexportedCurrentCriterionResults).toBe(currentCriterionResults);
  });
});
