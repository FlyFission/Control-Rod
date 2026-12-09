# Trace: an inconclusive pre-check waits for the person

| Requirement | Change | Tests and checks | Disposition |
|---|---|---|---|
| FR-01 An inconclusive check queues no author run; a fail still does. | `finishPreCheck` | `inconclusive-check.test.ts` | implemented, test not run locally (needs the database) |
| FR-02 The card says it waits on the person, with a reason. | `waitsOnPersonAfterCheck`, `nextLine`, the inbox dispute item | `next.test.ts`, `board.test.ts`; `inconclusive-check.test.ts` | web implemented and run; server test not run locally |
| FR-03 An empty patch is nothing to publish. | `joinPatches`, `publishCheckout` | `change-files.test.ts`, `publish-checkout.test.ts` | implemented and run |
| FR-04 Intake writes criteria the checker can judge. | `packs/general/roles/intake.md`, three software playbooks | `checker-brief-text.test.ts` | implemented and run |
| FR-05 The checker knows the commit and how to report what it cannot see. | `reviewedCommitSection`, two checker role files | `checker-brief-text.test.ts` | implemented and run |
| FR-06 The author may run harmless file commands and knows how to avoid refused ones. | `software-author.tools.md`, `software-author.md` | `software-pack.test.ts` | implemented and run |
| FR-07 A run that is not handed out says why. | `logWhyWaiting`, independent-runtime hold | `wait-log.test.ts` | implemented and run; the hold path is not run locally |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 to FR-07 are met: an inconclusive check queues no author run and the card says it waits on the person; a fail still goes back to the author; an empty patch is nothing to publish; intake, the checker and the author are told what each can do; a run that is not handed out says why in the log.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
