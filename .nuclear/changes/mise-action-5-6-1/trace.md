# Trace: Bump jdx/mise-action from 5.5.0 to 5.6.1

| Need | Code | Test |
| --- | --- | --- |
| Same SHA pin, newer release | `.github/workflows/*.yml` (17 uses) | every job using the action in CI |
| SHA is the tag's commit | `ea69a564` | `gh api repos/jdx/mise-action/git/ref/tags/v5.6.1` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that installs tools runs the 5.6.1 release of the action, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
