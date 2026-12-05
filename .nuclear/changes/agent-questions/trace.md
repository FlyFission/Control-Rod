# Trace: Agents ask the owner mid-run, and a lane per agent

| Need | Code | Test |
| --- | --- | --- |
| Park on a question | `services/api/src/questions.ts`, `services/api/src/work.ts` (`finishAuthor`) | `services/api/test/questions.test.ts` |
| Answer and resume | `services/api/src/work.ts` (`answerQuestion`, `buildJob`), `services/api/src/app.ts` | `services/api/test/questions.test.ts` |
| Contract | `spec/api.tsp` and regenerated files | `pnpm spec` check in CI |
| Inbox and drawer | `apps/web/src/features/board/BoardReviewDrawer.tsx`, `apps/web/src/lib/attention.ts` | `apps/web/src/features/board/answer-question.test.tsx` |
| Lane per agent | `apps/web/src/lib/council.ts`, `apps/web/src/features/board/BoardView.tsx` | `apps/web/src/lib/council.test.ts`, `apps/web/src/features/board/board.test.tsx` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author that writes `QUESTION.json` parks its card in work, the question reaches the Inbox and the card drawer, and the answer resumes the author at the same round with the answer and its earlier outputs (`services/api/test/questions.test.ts`). The board groups cards by agent (`apps/web/src/lib/council.test.ts`, `apps/web/src/features/board/board.test.tsx`). Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
