# Basis: Stopped cards leave the Inbox once another card finishes their issue

**Change slug:** `replaced-cards`
**Owner:** Ben Huffer
**Date:** 2027-01-01
**Status:** In progress.

## Mission / need

Several cards can be started for one GitHub issue. When one is accepted, its stopped siblings stayed in the Inbox until a person closed each one (issue 583).

## Proposal

1. The server works out which stopped cards another card has made unnecessary, from the record, each time it is read (`services/api/src/replaced.ts`). It records no decision: closing a card for good stays a person's press.
2. Those cards leave the Inbox, the Board's columns and the Plant. They are listed under Closed cards, and each one names the accepted card that finished the issue.
3. Running the card again brings it back.
4. Spec (additive): `GET /packages/replaced`.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
| --- | --- | --- | --- | --- | --- |
| D1 | Start the track that settles old card attempts. | Chose "Yes, start both tracks" on the plan that lists old attempts as "They should close themselves" | 2027-01-01 18:51 America/New_York, project thread | Old attempts leave the Inbox on their own once a newer card finishes the issue. | Recording a final Close decision with no person. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A stopped card whose GitHub issue another card has finished leaves the Inbox, is listed under Closed cards and names the card that finished the issue; running it again brings it back (`services/api/test/replaced.test.ts`, `apps/web/src/features/board/board.test.tsx`, `apps/web/src/components/replaced-line.test.tsx`). Existing tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
