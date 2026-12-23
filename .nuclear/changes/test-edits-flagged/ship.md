# Ship: Say when a change also edits its tests

Release decision: **waiting for the owner. It adds to what the checker is told.**

- Rollback: revert the merge. No migration.
- Monitoring after merge: watch for notes on changes that did nothing wrong.
- Limits: no real agent has exercised this yet.

## Signature

None yet.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When the author's patch changes the test command, removes a test file or switches tests off, the checker's brief and the card say so. The verdict never changes from this alone, and a change that only adds tests says nothing.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
