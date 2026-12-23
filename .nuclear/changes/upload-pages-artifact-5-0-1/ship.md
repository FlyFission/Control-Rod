# Ship: Bump actions/upload-pages-artifact from 5.0.0 to 5.0.1

Release decision: **pending the owner's recorded yes**; merge on green CI after it.

- Rollback: revert the merge. No data.
- Monitoring: the next Pages deploy after merge: the site still builds and publishes.
- Limits: Not tested beyond CI: a real Pages deploy, which runs only on main.

## Signature

Pending. The agent fills this table from the owner's own answer; it never signs for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 561 to main once CI is green: `.github/workflows/pages.yml` |
| Question | Not asked yet. The agent asks it after the record is pushed, naming this PR and `.github/workflows/pages.yml`. |
| Answer | Pending |
| Given | Pending |
| Head when asked | Pending |
| Later changes | This record only (`.nuclear/` is not a trust surface) |
| Limit | Covers PR 561 as it stood when asked; merged only on green CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The Pages workflow runs the 5.0.1 release of the action, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
