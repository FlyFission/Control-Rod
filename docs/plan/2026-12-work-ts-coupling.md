# work.ts coupling

Issue #121. This page records how tightly `services/api/src/work.ts` is tied to the rest of the API, so later changes can be measured against it. The numbers come from a tool, not from a person. The tool also lists every import cycle in `src`. A test (`services/api/test/dependency-cycles.test.ts`) fails if a new cycle appears or if a listed cycle goes away.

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
