import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * No new import cycles in services/api/src (issue 121). The cycle list comes from
 * tools/coupling-report.mjs, which runs dependency-cruiser with type-only imports ignored.
 *
 * Each allowlisted cycle is one that existed when this guard was added. An entry that no longer
 * matches a reported path fails the test, so delete entries as the cycles are broken.
 * The tool reports one path per violating edge, so removing an edge can make the same loop appear as a
 * different path. Such a re-spelled path may be listed in place of the old one only if every adjacent
 * pair in it is an import that already existed. A path that contains a new import is a new cycle: fix
 * it, do not list it. Re-run `node tools/coupling-report.mjs` before deleting an entry.
 * The comment above each entry names a symbol each module takes from the next one around the loop.
 */
const ALLOWED_CYCLES: string[] = [
  // admin.ts uses autoDecide from work.ts; work.ts uses benchedRuntimes, setupView from setup.ts; setup.ts uses authorizeInstallSetting from admin.ts.
  "src/admin.ts > src/work.ts > src/setup.ts",
  // admin.ts uses autoDecide from work.ts; work.ts uses loadSavedWorkflowSpec from workflow-routes.ts; workflow-routes.ts uses setupView from setup.ts; setup.ts uses authorizeInstallSetting from admin.ts.
  "src/admin.ts > src/work.ts > src/workflow-routes.ts > src/setup.ts",
  // commands/executor.ts uses tx from db/index.ts; db/index.ts uses attachWriter, command, closeWriter from commands/executor.ts.
  "src/commands/executor.ts > src/db/index.ts",
  // outfall.ts uses HOST_GIT_ARGS, createCheckpoint, defaultWorkspaceRoot, hostGitEnv, resolveSafeWorkspaceRoot, resolveWithoutSymlinks from repos.ts; repos.ts uses freezeWorkspace from outfall.ts.
  "src/outfall.ts > src/repos.ts",
  // practice.ts uses createWorkspaceProject, listWorkspaceProjects from workspace-projects.ts; workspace-projects.ts uses refusePracticePick from practice.ts.
  "src/practice.ts > src/workspace-projects.ts",
  // preparation/artifacts.ts uses rawSha256 from preparation/basis.ts; preparation/basis.ts uses acceptedPackageOutputs from preparation/inputs.ts; preparation/inputs.ts uses requireAuthorOutputs from preparation/artifacts.ts.
  "src/preparation/artifacts.ts > src/preparation/basis.ts > src/preparation/inputs.ts",
  // preparation/artifacts.ts uses rawSha256 from preparation/basis.ts; preparation/basis.ts uses acceptedPackageOutputs from preparation/inputs.ts; preparation/inputs.ts uses currentPackage, subjectOf from work.ts; work.ts uses authorOutputIntegrity from preparation/artifacts.ts.
  "src/preparation/artifacts.ts > src/preparation/basis.ts > src/preparation/inputs.ts > src/work.ts",
  // preparation/artifacts.ts uses rawSha256 from preparation/basis.ts; preparation/basis.ts uses currentPackage from work.ts; work.ts uses authorOutputIntegrity from preparation/artifacts.ts.
  "src/preparation/artifacts.ts > src/preparation/basis.ts > src/work.ts",
  // preparation/artifacts.ts uses rawSha256 from preparation/basis.ts; preparation/basis.ts uses currentPackage from work.ts; work.ts uses preparedExecutionGuard, preparedJobInputs, quarantineCompletion from preparation/lifecycle.ts; preparation/lifecycle.ts uses requireAuthorOutputs from preparation/artifacts.ts.
  "src/preparation/artifacts.ts > src/preparation/basis.ts > src/work.ts > src/preparation/lifecycle.ts",
  // preparation/artifacts.ts uses rawSha256 from preparation/basis.ts; preparation/basis.ts uses currentPackage from work.ts; work.ts uses prepareCriterionResults, persistCriterionResults, preparedAcceptanceGuard, currentCriterionResults, criterionResultFlags, criterionResultSchemaInputs from preparation/results.ts; preparation/results.ts uses requireAuthorOutputs from preparation/artifacts.ts.
  "src/preparation/artifacts.ts > src/preparation/basis.ts > src/work.ts > src/preparation/results.ts",
  // preparation/artifacts.ts uses rawSha256 from preparation/basis.ts; preparation/basis.ts uses currentPackage from work.ts; work.ts uses prepareCriterionResults, persistCriterionResults, preparedAcceptanceGuard, currentCriterionResults, criterionResultFlags, criterionResultSchemaInputs from preparation/results.ts; preparation/results.ts uses preparedExecutionGuard from preparation/lifecycle.ts; preparation/lifecycle.ts uses requireAuthorOutputs from preparation/artifacts.ts.
  "src/preparation/artifacts.ts > src/preparation/basis.ts > src/work.ts > src/preparation/results.ts > src/preparation/lifecycle.ts",
  // preparation/basis.ts uses acceptedPackageOutputs from preparation/inputs.ts; preparation/inputs.ts uses rawSha256, captureInput, readBasisFile, readRepositoryBasis, resolveBasis from preparation/basis.ts.
  "src/preparation/basis.ts > src/preparation/inputs.ts",
  // preparation/basis.ts uses currentPackage from work.ts; work.ts uses preparedExecutionGuard, preparedJobInputs, quarantineCompletion from preparation/lifecycle.ts; preparation/lifecycle.ts uses rawSha256, resolveBasis from preparation/basis.ts.
  "src/preparation/basis.ts > src/work.ts > src/preparation/lifecycle.ts",
  // preparation/basis.ts uses currentPackage from work.ts; work.ts uses preparedExecutionGuard, preparedJobInputs, quarantineCompletion from preparation/lifecycle.ts; preparation/lifecycle.ts uses preparationForSubject from preparation/release.ts; preparation/release.ts uses resolveBasis from preparation/basis.ts.
  "src/preparation/basis.ts > src/work.ts > src/preparation/lifecycle.ts > src/preparation/release.ts",
  // preparation/basis.ts uses currentPackage from work.ts; work.ts uses preparationForSubject, preparedReleaseGuard, persistReleaseManifest from preparation/release.ts; preparation/release.ts uses resolveBasis from preparation/basis.ts.
  "src/preparation/basis.ts > src/work.ts > src/preparation/release.ts",
  // preparation/basis.ts uses currentPackage from work.ts; work.ts uses prepareCriterionResults, persistCriterionResults, preparedAcceptanceGuard, currentCriterionResults, criterionResultFlags, criterionResultSchemaInputs from preparation/results.ts; preparation/results.ts uses rawSha256 from preparation/basis.ts.
  "src/preparation/basis.ts > src/work.ts > src/preparation/results.ts",
  // preparation/basis.ts uses currentPackage from work.ts; work.ts uses prepareCriterionResults, persistCriterionResults, preparedAcceptanceGuard, currentCriterionResults, criterionResultFlags, criterionResultSchemaInputs from preparation/results.ts; preparation/results.ts uses preparationForSubject from preparation/release.ts; preparation/release.ts uses resolveBasis from preparation/basis.ts.
  "src/preparation/basis.ts > src/work.ts > src/preparation/results.ts > src/preparation/release.ts",
  // preparation/basis.ts uses currentPackage from work.ts; work.ts uses enrollPreparationTx, advancePreparationRevision from preparation/store.ts; preparation/store.ts uses captureInput, resolveBasis from preparation/basis.ts.
  "src/preparation/basis.ts > src/work.ts > src/preparation/store.ts",
  // preparation/inputs.ts uses currentPackage, subjectOf from work.ts; work.ts uses preparedExecutionGuard, preparedJobInputs, quarantineCompletion from preparation/lifecycle.ts; preparation/lifecycle.ts uses validateInputCoverage from preparation/inputs.ts.
  "src/preparation/inputs.ts > src/work.ts > src/preparation/lifecycle.ts",
  // preparation/inputs.ts uses currentPackage, subjectOf from work.ts; work.ts uses preparationForSubject, preparedReleaseGuard, persistReleaseManifest from preparation/release.ts; preparation/release.ts uses validateInputCoverage from preparation/inputs.ts.
  "src/preparation/inputs.ts > src/work.ts > src/preparation/release.ts",
  // preparation/inputs.ts uses currentPackage, subjectOf from work.ts; work.ts uses enrollPreparationTx, advancePreparationRevision from preparation/store.ts; preparation/store.ts uses refreshInputPins from preparation/inputs.ts.
  "src/preparation/inputs.ts > src/work.ts > src/preparation/store.ts",
  // preparation/store.ts uses currentPackage from work.ts; work.ts uses enrollPreparationTx, advancePreparationRevision from preparation/store.ts.
  "src/preparation/store.ts > src/work.ts",
  // signing-policy.ts uses resolveWorkspaceMode from workspace-projects.ts; workspace-projects.ts uses effectiveSigning, parseSteps, policySummary, signPolicy from signing-policy.ts.
  "src/signing-policy.ts > src/workspace-projects.ts",
];

function foundCycles(): string[] {
  const out = execFileSync(process.execPath, [fileURLToPath(new URL("../tools/coupling-report.mjs", import.meta.url)), "--cycles-only"], {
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
