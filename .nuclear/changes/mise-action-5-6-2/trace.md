# Trace: Bump jdx/mise-action from 5.6.1 to 5.6.2

| Need | Code | Test |
| --- | --- | --- |
| Same SHA pin, newer release | the 6 workflow files | CI on this PR, all five platforms |
| SHA is the tag's commit | `409a7858` | `gh api repos/jdx/mise-action/git/ref/tags/v5.6.2` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that runs mise-action uses the 5.6.2 release, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
