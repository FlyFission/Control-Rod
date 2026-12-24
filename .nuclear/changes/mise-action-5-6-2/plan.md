# Plan: Bump jdx/mise-action from 5.6.1 to 5.6.2

1. Merge main, then set the new SHA and its comment in every workflow.
2. Check the new SHA is the `v5.6.2` tag's commit. Open: a reviewer does this before merge.
3. Merge on green CI and the owner's recorded yes.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that installs tools runs the 5.6.2 release of the action, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
