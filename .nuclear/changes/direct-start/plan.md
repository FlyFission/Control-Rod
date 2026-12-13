# Plan: A simple ask goes straight to the author

1. `direct-start.ts` with unit tests.
2. `insertDraftTx` pulled out of `finishIntake`; `startWithoutIntake` in `createCapture`.
3. Tests in `test/prompt.test.ts`: simple ask drafted and released with no intake run; question, list and vague ask keep intake; Three-way (preset everything) keeps intake.
4. Full API suite, typecheck, PR, at most two review rounds, merge on the owner's yes.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A request typed against a repository, in a playbook software project whose signed policy releases routine cards on its own, that reads as exactly one change, is drafted into one package without an intake run and released at once. Questions, lists of tasks, vague asks, Nuclear-grade, capital projects, workflow packs, saved workflow specs, guided preparation, non-routine lanes and Three-way (a press before release) all keep intake. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
