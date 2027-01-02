# Plan: Stopped cards leave the Inbox once another card finishes their issue

1. Find a card's issue: the one it was brought in from, or the one its words name.
2. Leave replaced cards out of the office list that feeds the Inbox, and out of the Plant.
3. Spec and API: list replaced cards with the card that finished the issue.
4. Web: Closed cards list, and one line on the card.
5. Ask the sole maintainer for a recorded yes naming this pull request and `spec/`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A stopped card whose GitHub issue another card has finished leaves the Inbox, is listed under Closed cards and names the card that finished the issue; running it again brings it back (`services/api/test/replaced.test.ts`, `apps/web/src/features/board/board.test.tsx`, `apps/web/src/components/replaced-line.test.tsx`). Existing tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
