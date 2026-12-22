# Ship: See the change before accepting it

Release decision: **deferred**. Waiting for the owner's review and yes.

- Rollback: revert the merge. No data, route or migration.
- Monitoring after merge: accept one real card from the board and confirm the change was on screen before the press.
- Limits: tested on Linux with practice agents. No real agent's diff was accepted through the new path, and WebKit was not run locally.

## Signature

Pending. Not signed.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On the board, a card that is ready to accept says "Review and accept" and pressing it opens the card on its outputs, with Accept in the same drawer; nothing is signed by that press. The first screen, before any card exists, shows the task line, agent state and guide only, and the C key still opens a new card there. The full board returns with the first card or when the guide is hidden, and a hidden guide stays hidden after a reload. Web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
