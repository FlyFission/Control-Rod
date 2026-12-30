# Planning handoff trace

| Need | Code | Test in workflow-brief.test.ts |
|---|---|---|
| PR-01. Resume only verified work | planning-checkpoints.ts, work.ts buildJob and workflowEvent | Retry concurrency, changed workflow, request, attachment, receipt and file cases |
| Reject unusable notes at the source | work.ts finishIntake | Brainstorm with no output, only a package or blank notes |
| Preserve owner retry semantics | Existing requeueRun | Two retries yield one replacement and one draft |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Only a verified sequence of successful planning steps supplies notes. A changed or incomplete chain stops before dispatch. Two retry clicks create one replacement for the failed step. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
