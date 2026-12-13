# Ship: Tell a working card something

Release decision: **merge on green**. Owner's yes, 2026-12-13 17:25 UTC, decision card "Merge the five upgrade PRs one by one as each goes green?": "Yes, merge each on green" (this PR is the notes upgrade named on that card).

- Rollback: revert the merge. No data or migration.
- Monitoring after merge: on the owner's Mac, send a note to a working card; the card shows the run stopping and the next run starting with the note.
- Limits: tested with the fake runtime only.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A note to a running author stops it; when the daemon proves every process of that run ended, the stopped attempt is settled as abandoned in the note sender's name and the next run of the same round is queued with every note and the attempt's outputs. A process-group stop, or no containment report, waits for a person. Checks and prepared runs take no notes. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
