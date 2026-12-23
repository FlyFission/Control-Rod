# Ship: The checker sees what the last check found

Release decision: **waiting for the owner. It changes how work is checked, and edits `docs/adr/`.**

- Rollback: revert the merge. No migration.
- Monitoring after merge: compare how often round 2 passes before and after.
- Limits: no real agent has exercised this yet.

## Signature

None yet.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

From round 2 on, a check's brief lists the last failed check's findings as fenced data, after asking for a fresh check of the whole work. A first check, and any prepared run, gets the brief it gets today.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
