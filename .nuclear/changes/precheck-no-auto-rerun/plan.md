# Plan: an inconclusive pre-check waits for the person

1. API: `finishPreCheck` revises only on a fail; the inbox dispute item for an inconclusive check; the inbox prefers a decisive verdict of the same round over a later inconclusive one, as the package view does.
2. Web: the card line "Needs your decision" with its reason.
3. API: drop empty patches before joining.
4. Packs: intake, checker and author text; the author's tool list.
5. API: the checker brief names the commit; the claim scan logs why a run waits.
6. Tests at each layer; this record.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 to FR-07 are met: an inconclusive check queues no author run and the card says it waits on the person; a fail still goes back to the author; an empty patch is nothing to publish; intake, the checker and the author are told what each can do; a run that is not handed out says why in the log.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
