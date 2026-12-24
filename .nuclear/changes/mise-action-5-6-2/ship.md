# Ship: Bump jdx/mise-action from 5.6.1 to 5.6.2

Release decision: **pending the owner's recorded yes**; merge on green CI after it.

- Rollback: revert the merge. No data.
- Monitoring: the next runs of the six workflows on main after merge: they install tools through mise as before.
- Limits: Not tested beyond CI: nothing; every affected workflow runs in CI on this PR.

## Signature

Pending. The agent fills this table from the owner's own answer; it never signs for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 574 to main once CI is green: the six workflow files under `.github/workflows/` |
| Question | Not asked yet. The agent asks it after the record is pushed, naming this PR and the `.github/workflows/` files it changes. |
| Answer | Pending |
| Given | Pending |
| Head when asked | Pending |
| Later changes | This record only (`.nuclear/` is not a trust surface) |
| Limit | Covers PR 574 as it stood when asked; merged only on green CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that runs mise-action uses the 5.6.2 release, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
