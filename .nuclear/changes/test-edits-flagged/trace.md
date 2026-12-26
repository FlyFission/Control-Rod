# Trace: Say when a change also edits its tests

| Need | Code | Test |
| --- | --- | --- |
| The three edits, and what is left alone | `test-changes.ts` | `test-changes.test.ts` |
| Checker told; verdict unchanged | `work.ts` buildJob, finishPreCheck | `tests-gate.test.ts` "tells the checker and the card..." |
| The card says it | `TestsLine.tsx` | `tests-line.test.tsx` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When the author's patch changes the test command, removes a test file or switches tests off, the checker's brief and the card say so. The verdict never changes from this alone, and a change that only adds tests says nothing.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
