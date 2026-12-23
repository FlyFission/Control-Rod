# Ship: Get the repo and first run ready for new people

Release decision: **pending the owner**.

- Rollback: revert the merge. No data.
- Monitoring: the first later-round checks after merge, and `controlrod doctor` on the next packaged release.
- Limits: not tested: a real agent as checker without the notes, and `doctor` inside a newly built installer.

## Signature

Not given yet.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The public pages match what the code does, `controlrod doctor` is right on a packaged install, and no checker input holds the author's notes about its own work.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
