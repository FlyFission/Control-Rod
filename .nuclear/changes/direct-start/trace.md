# Trace: A simple ask goes straight to the author

| Need | Code | Test |
| --- | --- | --- |
| One change read as simple; questions, lists, vague asks not | `direct-start.ts` simpleChange | `direct-start.test.ts` |
| Package shaped as intake drafts a small change | `direct-start.ts` directPackage | `direct-start.test.ts`, `prompt.test.ts` "a simple ask goes straight to the author" |
| No intake run, released, author queued | `work.ts` startWithoutIntake | `prompt.test.ts` same |
| Question, list, vague ask keep intake | same | same |
| Three-way (press before release) keeps intake | `work.ts` policyReleasesNow gate | `prompt.test.ts` "with a press before release (Three-way on)..." |
| Intake drafts unchanged | `work.ts` insertDraftTx | full API suite |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A request typed against a repository, in a playbook software project whose signed policy releases routine cards on its own, that reads as exactly one change, is drafted into one package without an intake run and released at once. Questions, lists of tasks, vague asks, Nuclear-grade, capital projects, workflow packs, saved workflow specs, guided preparation, non-routine lanes and Three-way (a press before release) all keep intake. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
