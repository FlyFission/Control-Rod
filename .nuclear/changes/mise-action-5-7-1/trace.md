# Trace: Bump jdx/mise-action from 5.6.2 to 5.7.1

| Need | Code | Test |
| --- | --- | --- |
| Same SHA pin, newer release | the 6 workflow files | CI on this PR, all five platforms |
| One SHA in every use | `a5ec3d50` | `grep` for `jdx/mise-action@` under `.github` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that runs mise-action uses the 5.7.1 release, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
