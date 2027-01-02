# Ship: Stopped cards leave the Inbox once another card finishes their issue

Release decision: **approved by the owner, 2027-01-01** (the table below); merge on green CI.

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Change `spec/` and merge once CI is green (sole-maintainer sign-off), PR 667; `spec/` is unchanged since the question was asked | "Merge these 18 pull requests, each once its checks are green? Protected files: daemon/internal/runner/ in 658, .github/workflows/ in 644 (six files), spec/ in 667." | "Yes, merge all 18 when green" | 2027-01-01 7:49 PM ET (2027-01-02T00:49:27Z) | option the owner pressed on a decision card in the project thread | recorded by the agent; not the maintainer's signature |

## Rollback and monitoring

- Rollback: revert the merge. Nothing is stored, so the cards return to the Inbox as they were.
- Monitoring: the Board lists replaced cards under Closed cards, each with the card that finished its issue.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A stopped card whose GitHub issue another card has finished leaves the Inbox, is listed under Closed cards and names the card that finished the issue; running it again brings it back (`services/api/test/replaced.test.ts`, `apps/web/src/features/board/board.test.tsx`, `apps/web/src/components/replaced-line.test.tsx`). Existing tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
