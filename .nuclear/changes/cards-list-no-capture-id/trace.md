# Trace: `controlrod cards` lists a capture that is not planned yet without a C-id (#470)

| Need | Code | Test |
| --- | --- | --- |
| A capture is listed without its capture id | `scripts/lib/cards.mjs` `listCards` | `scripts/test/cards.test.mjs`: "lists new captures and cards by column" |
| A held capture still shows why | same function | `scripts/test/cards.test.mjs`: "a card whose run ended reads Did not finish..." |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A not-yet-planned capture reads "(gets its id once planned)" in `controlrod cards`, and the id appears once planning gives it one.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
