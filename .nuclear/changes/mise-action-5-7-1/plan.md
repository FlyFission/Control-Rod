# Plan: Bump jdx/mise-action from 5.6.2 to 5.7.1

1. Replace the old SHA and its comment in the 6 workflows.
2. Check every use carries the same SHA and no old one remains.
3. Merge on green CI and the owner's recorded yes.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that runs mise-action uses the 5.7.1 release, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
