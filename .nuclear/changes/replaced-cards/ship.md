# Ship: Stopped cards leave the Inbox once another card finishes their issue

Release decision: **waiting for the sole maintainer's recorded yes on `spec/`.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Change `spec/` and merge once CI is green (sole-maintainer sign-off) | pending | pending | pending | pending | pending |

## Rollback and monitoring

- Rollback: revert the merge. Nothing is stored, so the cards return to the Inbox as they were.
- Monitoring: the Board lists replaced cards under Closed cards, each with the card that finished its issue.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A stopped card whose GitHub issue another card has finished leaves the Inbox, is listed under Closed cards and names the card that finished the issue; running it again brings it back (`services/api/test/replaced.test.ts`, `apps/web/src/features/board/board.test.tsx`, `apps/web/src/components/replaced-line.test.tsx`). Existing tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
