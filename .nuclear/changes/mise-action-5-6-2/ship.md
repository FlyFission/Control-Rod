# Ship: Bump jdx/mise-action from 5.6.1 to 5.6.2

Release decision: **pending the owner's recorded yes**; merge on green CI after it.

- Rollback: revert the merge. No data.
- Monitoring: the first CI runs after merge: any job that installs tools through `mise-action`.
- Limits: Not tested beyond CI. The agent has not checked the SHA against the upstream `v5.6.2` tag.

## Signature

Pending. The agent fills this table from the owner's own answer; it never signs for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 552 to main once CI is green: `.github/workflows/` |
| Question | Not asked yet. It must name this PR and `.github/workflows/`. |
| Answer | Pending |
| Given | Pending |
| Head when asked | Pending |
| Later changes | Pending |
| Limit | Covers PR 552 as it stands when asked; merged only on green CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that installs tools runs the 5.6.2 release of the action, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
