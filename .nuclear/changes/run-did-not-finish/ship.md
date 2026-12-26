# Ship: Fix what the ten-card run exposed: Did not finish, ghost runs, self-check, terminal search

Release decision: **owner signed off on `spec/` in PR #364; merge on green CI.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Change `spec/` in PR #364 and merge once CI is green (sole-maintainer sign-off) | Project chat post, "Needs you": "Your yes to merge 364, 366 and 367, plus 359 from earlier. PR 364 changes one line in the spec, so it needs your recorded sign-off." | "Yes merge all" | 2026-12-08 22:57 America/New_York (2026-12-09 03:57 UTC) | Ben's reply to that post in the project chat | Recorded by the agent; not the maintainer's signature or initials |

## Rollback and monitoring

- Rollback: revert the merge. Failed and stopped runs go back to the `dispute` kind; nothing stored changes.
- Monitoring: the Inbox, board counts and notifications on the next autonomy run.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A failed or stopped run reaches the Inbox as `unfinished` ("Did not finish") with the same decisions and requeue rule as before (`services/api/test/runs.test.ts`, `services/api/test/inbox.test.ts`); the board count skips held runs and runs waiting on unaccepted cards (`apps/web/src/features/board/queued-waiting.test.ts`, `board.test.tsx`); one agent on both columns is said with a one-press fix (`apps/web/src/lib/selfCheck.test.ts`); terminal search covers nothing (`apps/web/e2e/card-terminal-run.spec.ts`). Repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
