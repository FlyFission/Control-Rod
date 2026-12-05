# Plan: Agents ask the owner mid-run, and a lane per agent

1. Spec the question, the item kinds and the answer operation; regenerate.
2. API: park on `QUESTION.json`, list open questions, answer and resume, add the brief guide.
3. Web: Inbox and drawer answer flow, and the Agent group-by on the board.
4. Ask the sole maintainer for a recorded yes naming this pull request and `spec/`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author that writes `QUESTION.json` parks its card in work, the question reaches the Inbox and the card drawer, and the answer resumes the author at the same round with the answer and its earlier outputs (`services/api/test/questions.test.ts`). The board groups cards by agent (`apps/web/src/lib/council.test.ts`, `apps/web/src/features/board/board.test.tsx`). Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
