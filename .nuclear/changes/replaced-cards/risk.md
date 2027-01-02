# Risk: Stopped cards leave the Inbox once another card finishes their issue

- R-01: A card that still matters is put away. Mitigated: it must be stopped with nothing queued, in the same repository and for the same issue, asked for before the issue was finished, and every card of the finishing request must be accepted. It stays one press away under Closed cards and can be run again.
- R-02: A card names an issue it does not finish ("issue 12" in its first line) and, once accepted, puts away a stopped card for that issue. Accepted: the put-away card says which card replaced it, and nothing was decided or lost.
- R-03: A lost run nobody has settled is hidden. Mitigated: such a card stays in the Inbox.
- Trust surface: `spec/` (additive, no breaking change). Needs the sole maintainer's recorded yes naming this pull request and `spec/`.

## Selected mode

- **Mode:** Standard
- Basis: a read-only view of the record; no kernel, policy, sign-in or signing change, and a revert undoes it.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A stopped card whose GitHub issue another card has finished leaves the Inbox, is listed under Closed cards and names the card that finished the issue; running it again brings it back (`services/api/test/replaced.test.ts`, `apps/web/src/features/board/board.test.tsx`, `apps/web/src/components/replaced-line.test.tsx`). Existing tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
