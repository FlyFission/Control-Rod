# work.ts coupling

Issue #121. This page records how tightly `services/api/src/work.ts` is tied to the rest of the API, so later changes can be measured against it. The numbers come from a tool, not from a person. The tool also lists one cycle path for each import that sits in a loop in `src`. A test (`services/api/test/dependency-cycles.test.ts`) fails if a new path appears or if a listed path is no longer reported.

## Baseline

- Source commit: `f0e238ba0fe390bac118b98f1a4905431c03ef94` (`src/work.ts` is unchanged from it).
- Command: `cd services/api && node tools/coupling-report.mjs`
- Output:

```json
{
  "file": "src/work.ts",
  "lines": 4873,
  "bytes": 280501,
  "importStatements": 50,
  "importedByFiles": 19,
  "cycleCount": 29,
  "cycles": [
    "src/admin.ts > src/budgets.ts > src/work.ts > src/setup.ts",
    "src/admin.ts > src/budgets.ts > src/work.ts > src/workflow-routes.ts > src/setup.ts",
    "src/admin.ts > src/work.ts > src/setup.ts",
    "src/admin.ts > src/work.ts > src/workflow-routes.ts > src/setup.ts",
    "src/budgets.ts > src/work.ts",
    "src/commands/executor.ts > src/db/index.ts",
    "src/outfall.ts > src/repos.ts",
    "src/practice.ts > src/workspace-projects.ts",
    "src/preparation/artifacts.ts > src/preparation/basis.ts > src/preparation/inputs.ts",
    "src/preparation/artifacts.ts > src/preparation/basis.ts > src/work.ts",
    "src/preparation/artifacts.ts > src/work.ts",
    "src/preparation/artifacts.ts > src/work.ts > src/preparation/lifecycle.ts",
    "src/preparation/artifacts.ts > src/work.ts > src/preparation/results.ts",
    "src/preparation/basis.ts > src/preparation/inputs.ts",
    "src/preparation/basis.ts > src/work.ts > src/preparation/lifecycle.ts",
    "src/preparation/basis.ts > src/work.ts > src/preparation/release.ts",
    "src/preparation/basis.ts > src/work.ts > src/preparation/results.ts",
    "src/preparation/basis.ts > src/work.ts > src/preparation/store.ts",
    "src/preparation/inputs.ts > src/work.ts > src/preparation/lifecycle.ts",
    "src/preparation/inputs.ts > src/work.ts > src/preparation/release.ts",
    "src/preparation/inputs.ts > src/work.ts > src/preparation/store.ts",
    "src/preparation/lifecycle.ts > src/preparation/release.ts > src/work.ts",
    "src/preparation/lifecycle.ts > src/work.ts",
    "src/preparation/lifecycle.ts > src/work.ts > src/preparation/results.ts",
    "src/preparation/release.ts > src/work.ts",
    "src/preparation/release.ts > src/work.ts > src/preparation/results.ts",
    "src/preparation/results.ts > src/work.ts",
    "src/preparation/store.ts > src/work.ts",
    "src/signing-policy.ts > src/workspace-projects.ts"
  ]
}
```

## After the first leaves

- Source commit: `5250bbab9f9027a0646a183e95dbfb0b69e3a319` (the last of the leaf moves; this section was added after it).
- Command: `cd services/api && node tools/coupling-report.mjs`
- Output:

```json
{
  "file": "src/work.ts",
  "lines": 4754,
  "bytes": 274790,
  "importStatements": 53,
  "importedByFiles": 8,
  "cycleCount": 23,
  "cycles": [
    "src/admin.ts > src/work.ts > src/setup.ts",
    "src/admin.ts > src/work.ts > src/workflow-routes.ts > src/setup.ts",
    "src/commands/executor.ts > src/db/index.ts",
    "src/outfall.ts > src/repos.ts",
    "src/practice.ts > src/workspace-projects.ts",
    "src/preparation/artifacts.ts > src/preparation/basis.ts > src/preparation/inputs.ts",
    "src/preparation/artifacts.ts > src/preparation/basis.ts > src/preparation/inputs.ts > src/work.ts",
    "src/preparation/artifacts.ts > src/preparation/basis.ts > src/work.ts",
    "src/preparation/artifacts.ts > src/preparation/basis.ts > src/work.ts > src/preparation/lifecycle.ts",
    "src/preparation/artifacts.ts > src/preparation/basis.ts > src/work.ts > src/preparation/results.ts",
    "src/preparation/artifacts.ts > src/preparation/basis.ts > src/work.ts > src/preparation/results.ts > src/preparation/lifecycle.ts",
    "src/preparation/basis.ts > src/preparation/inputs.ts",
    "src/preparation/basis.ts > src/work.ts > src/preparation/lifecycle.ts",
    "src/preparation/basis.ts > src/work.ts > src/preparation/lifecycle.ts > src/preparation/release.ts",
    "src/preparation/basis.ts > src/work.ts > src/preparation/release.ts",
    "src/preparation/basis.ts > src/work.ts > src/preparation/results.ts",
    "src/preparation/basis.ts > src/work.ts > src/preparation/results.ts > src/preparation/release.ts",
    "src/preparation/basis.ts > src/work.ts > src/preparation/store.ts",
    "src/preparation/inputs.ts > src/work.ts > src/preparation/lifecycle.ts",
    "src/preparation/inputs.ts > src/work.ts > src/preparation/release.ts",
    "src/preparation/inputs.ts > src/work.ts > src/preparation/store.ts",
    "src/preparation/store.ts > src/work.ts",
    "src/signing-policy.ts > src/workspace-projects.ts"
  ]
}
```

### Before and after

Every number is copied from the two outputs on this page. "Imports" is `importStatements`: the count of import statements in `work.ts`. It counts statements, not names, so it can go up when code moves out (work.ts now imports the new leaf files). "Importers" is `importedByFiles`: files under `src/` that import `work.ts`.

| Measure | Before (`f0e238ba`) | After (`5250bbab`) |
| --- | --- | --- |
| Lines in `work.ts` | 4873 | 4754 |
| Import statements in `work.ts` | 50 | 53 |

"After" is measured with `node services/api/tools/coupling-report.mjs` after merging `main` at `69b18424`, which adds one import to `work.ts`; on the branch alone it was 4753 lines and 52 imports.
| Files that import `work.ts` | 19 | 8 |
| Allowlisted cycle paths | 29 | 23 |

Read the cycle row with care. The tool reports one path per violating edge, not one per distinct loop. When the `Refusal` edges went away, nine old paths disappeared and six new ones appeared: the same loops, reported through different and longer routes. So 23 is not "six fewer loops than 29", and no new loop was added. The cycle allowlist went 29, 26, 26, 23 across the four tasks (cycle guard, `run-limits.ts`, `work-contracts.ts`, `work-types.ts`).

### Later step: `rawSha256` (2026-12-24)

`rawSha256` moved from `src/preparation/basis.ts` to a leaf, `src/preparation/raw-digest.ts`. `artifacts.ts` imported `basis.ts` only for it, and so did `results.ts`, so both of those imports are gone. Measured at `f736708a` with `node tools/coupling-report.mjs --cycles-only`, before and after the move: 23 paths, then 17. Seven paths disappeared and one appeared, `basis.ts > work.ts > results.ts > lifecycle.ts`, which is an old loop by a longer route: every import in it was already there. `work.ts` itself did not change.

### Later step: publishing (2027-01-01)

Task 5. Publishing moved from `work.ts` to `src/work-publish.ts`: opening the pull request for accepted work, resuming at start, undoing a local landing, and reading the latest attempt for the card. `app.ts` still hands `publishAccepted` to acceptance as `cfg.publish`, so acceptance does not import it. `work.ts` imports one name back, `pullRequestOf`, for the package view. `work-publish.ts` does not import `work.ts`.

Measured with `node tools/coupling-report.mjs`, before at `5e78db12` and after the move:

| Measure | Before | After |
| --- | --- | --- |
| Lines in `work.ts` | 5452 | 5159 |
| Import statements in `work.ts` | 72 | 67 |
| Files that import `work.ts` | 6 | 6 |
| Allowlisted cycle paths | 7 | 7 |

The line count before is higher than in the table above because `work.ts` grew between the two dates. The fall from 17 cycle paths to 7 came from pull request 640, which moved the package and subject reads, not from this step.

## What is left

Extraction-plan tasks still to do (`docs/superpowers/plans/2026-11-25-work-ts-extraction.md`), by new module:

- Task 3: `work-queue.ts` (`queueRun`).
- Task 4: `work-acceptance.ts`.
- Task 6: `work-verification.ts`.
- Task 7: `work-intake.ts`.
- Task 8: rename what remains of `work.ts` to `work-execution.ts`.

Cycles still allowlisted (7 paths), grouped by cause:

- 2 paths run through `work.ts`, `setup.ts`, `workflow-routes.ts` and `admin.ts`, via the function `autoDecide`. Task 4 moves it.
- 1 path is inside `src/preparation/*` (`basis.ts`, `inputs.ts`).
- 4 paths do not involve `work.ts` or the preparation modules (`commands/executor.ts` and `db/index.ts`; `outfall.ts` and `repos.ts`; `practice.ts` and `workspace-projects.ts`; `signing-policy.ts` and `workspace-projects.ts`).

The extraction plan's importer list for its Task 8 is incomplete. It names `app.ts`, `inbox.ts`, `person-verification.ts` and `figures.ts`. At `5250bbab`, `git grep -l -E "work\.js\"" -- services/api/src` finds these eight:

- `src/admin.ts`
- `src/app.ts`
- `src/inbox.ts`
- `src/person-verification.ts`
- `src/preparation/basis.ts`
- `src/preparation/inputs.ts`
- `src/preparation/store.ts`
- `src/prompt.ts`

`figures.ts` no longer imports `work.js` (it was updated in the types move), and `admin.ts`, `prompt.ts` and three preparation modules are missing from the plan. Tests that import `work.js` are not in this list.
