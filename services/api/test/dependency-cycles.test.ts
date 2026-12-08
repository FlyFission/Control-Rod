import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * No new import cycles in services/api/src (issue 121). The cycle list comes from
 * tools/coupling-report.mjs, which runs dependency-cruiser with type-only imports ignored.
 *
 * Each allowlisted cycle is one that existed when this guard was added. An entry that no longer
 * matches a real cycle fails the test, so delete entries as the cycles are broken. Do not add new ones.
 * A "stale entry" failure can also mean the reported path of a cycle changed (the tool reports one
 * path per violating edge), not that the loop is gone: re-run `node tools/coupling-report.mjs` before deleting an entry.
 * The comment above each entry names a symbol each module takes from the next one around the loop.
 */
const ALLOWED_CYCLES: string[] = [
  // admin.ts uses checkBudget from budgets.ts; budgets.ts uses MAX_RUN_EVENTS from work.ts; work.ts uses benchedRuntimes, setupView from setup.ts; setup.ts uses authorizeInstallSetting from admin.ts.
  "src/admin.ts > src/budgets.ts > src/work.ts > src/setup.ts",
  // admin.ts uses checkBudget from budgets.ts; budgets.ts uses MAX_RUN_EVENTS from work.ts; work.ts uses loadSavedWorkflowSpec from workflow-routes.ts; workflow-routes.ts uses setupView from setup.ts; setup.ts uses authorizeInstallSetting from admin.ts.
  "src/admin.ts > src/budgets.ts > src/work.ts > src/workflow-routes.ts > src/setup.ts",
  // admin.ts uses Refusal, autoDecide from work.ts; work.ts uses benchedRuntimes, setupView from setup.ts; setup.ts uses authorizeInstallSetting from admin.ts.
  "src/admin.ts > src/work.ts > src/setup.ts",
  // admin.ts uses Refusal, autoDecide from work.ts; work.ts uses loadSavedWorkflowSpec from workflow-routes.ts; workflow-routes.ts uses setupView from setup.ts; setup.ts uses authorizeInstallSetting from admin.ts.
  "src/admin.ts > src/work.ts > src/workflow-routes.ts > src/setup.ts",
  // budgets.ts uses MAX_RUN_EVENTS from work.ts; work.ts uses budgetOfHold, minutesUp, noteBudgetCrossings from budgets.ts.
  "src/budgets.ts > src/work.ts",
  // commands/executor.ts uses tx from db/index.ts; db/index.ts uses attachWriter, command, closeWriter from commands/executor.ts.
  "src/commands/executor.ts > src/db/index.ts",
  // outfall.ts uses HOST_GIT_ARGS, createCheckpoint, defaultWorkspaceRoot from repos.ts; repos.ts uses freezeWorkspace from outfall.ts.
  "src/outfall.ts > src/repos.ts",
  // practice.ts uses createWorkspaceProject, listWorkspaceProjects from workspace-projects.ts; workspace-projects.ts uses refusePracticePick from practice.ts.
  "src/practice.ts > src/workspace-projects.ts",
  // preparation/artifacts.ts uses rawSha256 from preparation/basis.ts; preparation/basis.ts uses acceptedPackageOutputs from preparation/inputs.ts; preparation/inputs.ts uses requireAuthorOutputs from preparation/artifacts.ts.
  "src/preparation/artifacts.ts > src/preparation/basis.ts > src/preparation/inputs.ts",
  // preparation/artifacts.ts uses rawSha256 from preparation/basis.ts; preparation/basis.ts uses currentPackage, Refusal from work.ts; work.ts uses authorOutputIntegrity from preparation/artifacts.ts.
  "src/preparation/artifacts.ts > src/preparation/basis.ts > src/work.ts",
  // preparation/artifacts.ts uses Refusal from work.ts; work.ts uses authorOutputIntegrity from preparation/artifacts.ts.
  "src/preparation/artifacts.ts > src/work.ts",
  // preparation/artifacts.ts uses Refusal from work.ts; work.ts uses preparedExecutionGuard, preparedJobInputs, quarantineCompletion from preparation/lifecycle.ts; preparation/lifecycle.ts uses requireAuthorOutputs from preparation/artifacts.ts.
  "src/preparation/artifacts.ts > src/work.ts > src/preparation/lifecycle.ts",
  // preparation/artifacts.ts uses Refusal from work.ts; work.ts uses prepareCriterionResults, persistCriterionResults, preparedAcceptanceGuard from preparation/results.ts; preparation/results.ts uses requireAuthorOutputs from preparation/artifacts.ts.
  "src/preparation/artifacts.ts > src/work.ts > src/preparation/results.ts",
  // preparation/basis.ts uses acceptedPackageOutputs from preparation/inputs.ts; preparation/inputs.ts uses rawSha256, captureInput, readBasisFile from preparation/basis.ts.
  "src/preparation/basis.ts > src/preparation/inputs.ts",
  // preparation/basis.ts uses currentPackage, Refusal from work.ts; work.ts uses preparedExecutionGuard, preparedJobInputs, quarantineCompletion from preparation/lifecycle.ts; preparation/lifecycle.ts uses rawSha256, resolveBasis from preparation/basis.ts.
  "src/preparation/basis.ts > src/work.ts > src/preparation/lifecycle.ts",
  // preparation/basis.ts uses currentPackage, Refusal from work.ts; work.ts uses preparationForSubject, preparedReleaseGuard, persistReleaseManifest from preparation/release.ts; preparation/release.ts uses resolveBasis from preparation/basis.ts.
  "src/preparation/basis.ts > src/work.ts > src/preparation/release.ts",
  // preparation/basis.ts uses currentPackage, Refusal from work.ts; work.ts uses prepareCriterionResults, persistCriterionResults, preparedAcceptanceGuard from preparation/results.ts; preparation/results.ts uses rawSha256 from preparation/basis.ts.
  "src/preparation/basis.ts > src/work.ts > src/preparation/results.ts",
  // preparation/basis.ts uses currentPackage, Refusal from work.ts; work.ts uses enrollPreparationTx, advancePreparationRevision from preparation/store.ts; preparation/store.ts uses captureInput, resolveBasis from preparation/basis.ts.
  "src/preparation/basis.ts > src/work.ts > src/preparation/store.ts",
  // preparation/inputs.ts uses currentPackage, subjectOf, Refusal from work.ts; work.ts uses preparedExecutionGuard, preparedJobInputs, quarantineCompletion from preparation/lifecycle.ts; preparation/lifecycle.ts uses validateInputCoverage from preparation/inputs.ts.
  "src/preparation/inputs.ts > src/work.ts > src/preparation/lifecycle.ts",
  // preparation/inputs.ts uses currentPackage, subjectOf, Refusal from work.ts; work.ts uses preparationForSubject, preparedReleaseGuard, persistReleaseManifest from preparation/release.ts; preparation/release.ts uses validateInputCoverage from preparation/inputs.ts.
  "src/preparation/inputs.ts > src/work.ts > src/preparation/release.ts",
  // preparation/inputs.ts uses currentPackage, subjectOf, Refusal from work.ts; work.ts uses enrollPreparationTx, advancePreparationRevision from preparation/store.ts; preparation/store.ts uses refreshInputPins from preparation/inputs.ts.
  "src/preparation/inputs.ts > src/work.ts > src/preparation/store.ts",
  // preparation/lifecycle.ts uses preparationForSubject from preparation/release.ts; preparation/release.ts uses Refusal from work.ts; work.ts uses preparedExecutionGuard, preparedJobInputs, quarantineCompletion from preparation/lifecycle.ts.
  "src/preparation/lifecycle.ts > src/preparation/release.ts > src/work.ts",
  // preparation/lifecycle.ts uses Refusal from work.ts; work.ts uses preparedExecutionGuard, preparedJobInputs, quarantineCompletion from preparation/lifecycle.ts.
  "src/preparation/lifecycle.ts > src/work.ts",
  // preparation/lifecycle.ts uses Refusal from work.ts; work.ts uses prepareCriterionResults, persistCriterionResults, preparedAcceptanceGuard from preparation/results.ts; preparation/results.ts uses preparedExecutionGuard from preparation/lifecycle.ts.
  "src/preparation/lifecycle.ts > src/work.ts > src/preparation/results.ts",
  // preparation/release.ts uses Refusal from work.ts; work.ts uses preparationForSubject, preparedReleaseGuard, persistReleaseManifest from preparation/release.ts.
  "src/preparation/release.ts > src/work.ts",
  // preparation/release.ts uses Refusal from work.ts; work.ts uses prepareCriterionResults, persistCriterionResults, preparedAcceptanceGuard from preparation/results.ts; preparation/results.ts uses preparationForSubject from preparation/release.ts.
  "src/preparation/release.ts > src/work.ts > src/preparation/results.ts",
  // preparation/results.ts uses Refusal from work.ts; work.ts uses prepareCriterionResults, persistCriterionResults, preparedAcceptanceGuard from preparation/results.ts.
  "src/preparation/results.ts > src/work.ts",
  // preparation/store.ts uses currentPackage, Refusal from work.ts; work.ts uses enrollPreparationTx, advancePreparationRevision from preparation/store.ts.
  "src/preparation/store.ts > src/work.ts",
  // signing-policy.ts uses resolveWorkspaceMode from workspace-projects.ts; workspace-projects.ts uses effectiveSigning, parseSteps, policySummary from signing-policy.ts.
  "src/signing-policy.ts > src/workspace-projects.ts",
];

function foundCycles(): string[] {
  const out = execFileSync(process.execPath, [new URL("../tools/coupling-report.mjs", import.meta.url).pathname, "--cycles-only"], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return (JSON.parse(out) as { cycles: string[] }).cycles;
}

describe("import cycles in services/api/src", () => {
  let found: string[] = [];
  beforeAll(() => {
    found = foundCycles();
  });

  it("has no cycle beyond the allowlist", () => {
    expect(found.filter((c) => !ALLOWED_CYCLES.includes(c))).toEqual([]);
  });

  it("has every allowlisted cycle still present", () => {
    expect(ALLOWED_CYCLES.filter((c) => !found.includes(c))).toEqual([]);
  });
});
