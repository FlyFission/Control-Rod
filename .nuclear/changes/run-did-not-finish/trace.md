# Trace: Fix what the ten-card run exposed: Did not finish, ghost runs, self-check, terminal search

| Need | Code | Test |
| --- | --- | --- |
| Did not finish | `services/api/src/work.ts`, `services/api/src/inbox.ts`, `apps/web/src/lib/attention.ts` | `services/api/test/runs.test.ts`, `services/api/test/inbox.test.ts`, `apps/web/src/lib/attention.test.ts`, `apps/web/src/lib/board.test.ts` |
| No ghost runs | `apps/web/src/features/board/useBoardData.ts`, `apps/web/src/lib/council.ts` | `apps/web/src/features/board/queued-waiting.test.ts`, `apps/web/src/features/board/board.test.tsx`, `apps/web/src/lib/council.test.ts` |
| Self-check note | `apps/web/src/lib/selfCheck.ts`, `apps/web/src/features/board/BoardView.tsx` | `apps/web/src/lib/selfCheck.test.ts`, `apps/web/src/features/board/board.test.tsx` |
| Terminal search | `apps/web/src/components/CardTerminal.tsx` | `apps/web/e2e/card-terminal-run.spec.ts` |
| Contract | `spec/api.tsp` and regenerated files | `pnpm spec` check in CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A failed or stopped run reaches the Inbox as `unfinished` ("Did not finish") with the same decisions and requeue rule as before (`services/api/test/runs.test.ts`, `services/api/test/inbox.test.ts`); the board count skips held runs and runs waiting on unaccepted cards (`apps/web/src/features/board/queued-waiting.test.ts`, `board.test.tsx`); one agent on both columns is said with a one-press fix (`apps/web/src/lib/selfCheck.test.ts`); terminal search covers nothing (`apps/web/e2e/card-terminal-run.spec.ts`). Repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
