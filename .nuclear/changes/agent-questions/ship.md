# Ship: Agents ask the owner mid-run, and a lane per agent

Release decision: **owner signed off on `spec/` in PR #308; merge on green CI.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Change `spec/` in PR #308 and merge once CI is green (sole-maintainer sign-off) | Decision card: "Sign off on PR 308 changing spec/, and merge it once CI is green?" (option: "I record your yes for PR 308 changing spec/ (an additive contract change) and merge once CI is green.") | Chose "Yes, sign spec/ and merge" | 2026-12-05 09:06 America/New_York (14:06 UTC) | Ben's project thread with the agent | Recorded by the agent; not the maintainer's signature or initials |

## Rollback and monitoring

- Rollback: revert the merge. Open questions stay as events but nothing reads them.
- Monitoring: the Inbox shows "An agent asked you" items; a card parked on a question stays in work.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author that writes `QUESTION.json` parks its card in work, the question reaches the Inbox and the card drawer, and the answer resumes the author at the same round with the answer and its earlier outputs (`services/api/test/questions.test.ts`). The board groups cards by agent (`apps/web/src/lib/council.test.ts`, `apps/web/src/features/board/board.test.tsx`). Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
