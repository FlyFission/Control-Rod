# Ship: A run lost when the runner restarted runs again once on its own

Release decision: **pending**. Merge needs the owner's yes.

- Rollback: revert the merge. No data or migration.
- Monitoring after merge: on Linux with cgroups, kill the runner mid-card; the card goes back to queued on its own once the launcher restarts the runner. On macOS (process groups) a lost author still waits, with the plain line.
- Limits: tested with the fake runtime only; no live kill on a real machine yet.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run lost because the runner restarted runs again once on its own, under a signing policy that lets cards run on their own, when the restarted runner accounted for it: an author only when its scope was proved empty (cgroup), a check also on process group evidence. A lost author on process group evidence waits for a person and says why in plain words. Never twice in one run chain. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
