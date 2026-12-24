# Basis: See the change before accepting it

**Change slug:** `review-before-accept`
**Owner:** Ben Huffer
**Date:** 2026-12-21
**Status:** Built, for owner review.

## Mission / need

A review of the whole app before launch, on a fresh install, found that Accept on a board card signed the work without showing it, though the product's promise is that a person reviews the change. It also found that a new person's first screen carried search, sorting, six empty columns and a color legend around the one thing to do, and that several messages named `pnpm cr`, a command an installed copy does not have.

## Proposal

1. The card's button for work ready to accept says "Review and accept" and opens the drawer. The same choice in "Move to" does the same. Accept is pressed in the drawer.
2. The drawer opens its Outputs row at once when the person may accept and there are outputs. If they already opened another row, it stays.
3. Until the first card exists, and while the guide is showing, the board leaves out search, view switches, columns and the legend.
4. "Hide guide" is read for the signed in person on each draw. It was read once, before the session arrived, so the guide came back on every reload.
5. Messages name `controlrod start`, `restart` and `verify`. The receipt a person downloads says `controlrod verify`.
6. Control Room panels use plain words ("Usage limits", "Waiting cards", "Local models"). Panel ids and saved layouts are unchanged.
7. The "Stop for me" switch wraps under its column name instead of running into the next column.

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Build the updates recommended by the launch review. | "Yes, do all your recommended updates" | 2026-12-21, in the authoring session, answering the review | Build each recommendation as a draft pull request. | Merging, publishing a release, signing certificates. |
| D2 | Open the drawer on Outputs rather than add a dialog. | none: authoring agent's choice, open to the owner | 2026-12-21, this session | The drawer already holds Accept and the change. It relaxes one line of `calm-drawer`, only for work ready to accept. | Any other card state. |
| D3 | Leave the columns out of the first screen. | none: authoring agent's choice, open to the owner | 2026-12-21, this session | See proposal item 3. | The board once a card exists. |

## Out of scope

Policy acceptance, signing rules, the case page, the terminal. `pr-receipt.ts` keeps `pnpm cr verify`, because its text is parsed when a receipt is checked.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On the board, a card that is ready to accept says "Review and accept" and pressing it opens the card on its outputs, with Accept in the same drawer; nothing is signed by that press. The first screen, before any card exists, shows the task line, agent state and guide only, and the C key still opens a new card there. The full board returns with the first card or when the guide is hidden, and a hidden guide stays hidden after a reload. Web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
