# Trace: See the change before accepting it

| Need | Code | Test |
| --- | --- | --- |
| The card's press opens the review and signs nothing | `CardActions.tsx` | `move.test.tsx`, `board.test.tsx` "acts from the card" |
| The change is open beside Accept | `BoardReviewDrawer.tsx` | `cockpit.test.tsx` "leads with the title", "previews a diff output at once" |
| Every kind of card still opens on its own change | same | `seven-jobs.test.tsx` |
| Calm first screen; the board returns | `BoardView.tsx` | `board.test.tsx` "guides a first run", "shows the whole board as soon as one card exists" |
| A hidden guide stays hidden | `FirstRunGuide.tsx` | `board.test.tsx` "keeps the guide hidden after a reload" |
| Keyboard order holds | same | `board-keyboard.test.tsx` |
| Receipt wording | `lib/receipt/model.ts` | `receipt.test.ts` and its snapshot |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On the board, a card that is ready to accept says "Review and accept" and pressing it opens the card on its outputs, with Accept in the same drawer; nothing is signed by that press. The first screen, before any card exists, shows the task line, agent state and guide only, and the C key still opens a new card there. The full board returns with the first card or when the guide is hidden, and a hidden guide stays hidden after a reload. Web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
