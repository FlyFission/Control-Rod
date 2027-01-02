# Trace: Stopped cards leave the Inbox once another card finishes their issue

| Need | Code | Test |
| --- | --- | --- |
| Which stopped cards are replaced | `services/api/src/replaced.ts` | `services/api/test/replaced.test.ts` |
| They leave the Inbox and the Plant | `services/api/src/work.ts`, `services/api/src/figures.ts` | `services/api/test/replaced.test.ts` |
| Closed cards list them | `apps/web/src/features/board/useBoardData.ts`, `apps/web/src/features/board/BoardView.tsx` | `apps/web/src/features/board/board.test.tsx` |
| The card names its replacement | `apps/web/src/components/ReplacedLine.tsx` | `apps/web/src/components/replaced-line.test.tsx` |
| Contract | `spec/api.tsp` and regenerated files | spec drift check in CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A stopped card whose GitHub issue another card has finished leaves the Inbox, is listed under Closed cards and names the card that finished the issue; running it again brings it back (`services/api/test/replaced.test.ts`, `apps/web/src/features/board/board.test.tsx`, `apps/web/src/components/replaced-line.test.tsx`). Existing tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
