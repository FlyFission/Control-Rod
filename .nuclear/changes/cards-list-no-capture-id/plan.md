# Plan: `controlrod cards` lists a capture that is not planned yet without a C-id (#470)

1. Print the placeholder for a capture in `listCards`.
2. Update the two tests that expected `C-<id>`.
3. Run `node --test scripts/test/cards.test.mjs`.
4. Merge on green CI and the owner's recorded yes.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A not-yet-planned capture reads "(gets its id once planned)" in `controlrod cards`, and the id appears once planning gives it one.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
