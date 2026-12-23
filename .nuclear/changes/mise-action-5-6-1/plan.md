# Plan: Bump jdx/mise-action from 5.5.0 to 5.6.1

1. Replace the old SHA and its comment in every workflow.
2. Check the new SHA is the `v5.6.1` tag's commit.
3. Merge on green CI and the owner's recorded yes.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that installs tools runs the 5.6.1 release of the action, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
