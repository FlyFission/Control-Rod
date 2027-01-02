# Ship: Bump jdx/mise-action from 5.6.2 to 5.7.1

Release decision: **approved by the owner, 2027-01-01** (the table below); merge on green CI.

- Rollback: revert the merge. No data.
- Monitoring: the next runs of the six workflows on main after merge: they install tools through mise as before.
- Limits: Not tested beyond CI: nothing; every affected workflow runs in CI on this PR.

## Signature

Recorded by the agent, not signed for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 644 to main once CI is green: the six workflow files under `.github/workflows/` |
| Question | "Merge these 18 pull requests, each once its checks are green? Protected files: daemon/internal/runner/ in 658, .github/workflows/ in 644 (six files), spec/ in 667." |
| Answer | "Yes, merge all 18 when green" |
| Given | 2027-01-01 7:49 PM ET (2027-01-02T00:49:27Z), the option the owner pressed on a decision card in the project thread |
| Head when asked | `539f2339464715f1144085d01fe175d7c5d7202f` |
| Later changes | This record only (`.nuclear/` is not a trust surface) |
| Limit | Covers PR 644 as it stood when asked; merged only on green CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that runs mise-action uses the 5.7.1 release, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
