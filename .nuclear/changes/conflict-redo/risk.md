# Risk: Redo a conflicting pull request on the latest code

- R-01: pushing over someone's work. A redo never writes the fix-up event, so the publisher takes its ordinary path to a new branch. A test holds this.
- R-02: text in the old patch steering an agent. It is attached, never in the card's words, and described as evidence. It is this card's own accepted work plus anything later pushed to that branch, so a person with write access could add to it. The new card is checked and accepted like any other.
- R-03: a redo that quietly drops part of the change. The brief asks for the same change and its tests, and for differences to be named; the independent check and acceptance follow. The old pull request stays open for comparison.
- R-04: duplicate cards. One per pull request and head, whichever of its cards was pressed. Two presses in the same instant could still make two, as with fix-ups; each would be an ordinary card.
- R-05: a stale answer from GitHub. An undecided answer is refused with "try again".
- Trust surfaces: `spec/` (additive). The owner's recorded yes is needed before merge.

## Selected mode

- **Mode:** Standard
- Basis: additive contract, existing publisher and checks unchanged, reversible by revert.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an accepted card whose own pull request is open and conflicts with its base, one press puts a card on the board that starts from the newest base with the old change attached. Once accepted it opens a pull request of its own that names the one it replaces. The old pull request and its branch are never changed. One such card is made per head. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
