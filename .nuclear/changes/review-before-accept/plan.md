# Plan: See the change before accepting it

1. `CardActions.tsx`, `BoardView.tsx`: the review press. `BoardReviewDrawer.tsx`: open on Outputs.
2. `BoardView.tsx`, `FirstRunGuide.tsx`: the first screen and the remembered guide choice.
3. Wording in the web app, the practice text and the receipt; the Control Room names.
4. Unit tests, browser tests, then a practice run from setup to accepted on a throwaway install.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On the board, a card that is ready to accept says "Review and accept" and pressing it opens the card on its outputs, with Accept in the same drawer; nothing is signed by that press. The first screen, before any card exists, shows the task line, agent state and guide only, and the C key still opens a new card there. The full board returns with the first card or when the guide is hidden, and a hidden guide stays hidden after a reload. Web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
