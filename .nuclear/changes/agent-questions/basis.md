# Basis: Agents ask the owner mid-run, and a lane per agent

**Change slug:** `agent-questions`
**Owner:** Ben Huffer
**Date:** 2026-12-05
**Status:** In progress.

## Mission / need

The project's goal is a council of agents at one table. Two pieces were missing. An agent that hit a real decision had to guess or fail, because it had no way to ask the person and carry on. And the board had no view of what each agent is doing and waiting on the person for.

## Proposal

1. An author run that needs a decision writes `QUESTION.json` (a question, two to four options, one recommended) and stops. The API records a `package.question` event instead of submitting the output, so the card stays in work and no check runs.
2. The question shows in the Inbox ("An agent asked you") and in the card drawer, recommended option first, with an optional note.
3. `POST /packages/{id}/runs/{runId}/answer` records `package.answer` and queues the author again at the same round. The brief carries the answer, and the asking run's outputs are its `previous/` folder.
4. Spec: `AgentQuestion`, the `question` kind on office and attention items, `PackageView.question`, and the answer operation. Generated files are regenerated, not hand-edited.
5. The board gains Group by: Agent (council).

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
| --- | --- | --- | --- | --- | --- |
| D1 | Build the council pieces next: mid-run questions and one screen of the agents. | "please work through these systematically, strategically, objectively, systematically, and sequentially" | 2026-12-05, project chat at 13:31 UTC, replying to the list of gaps that named both pieces | Build both as one change after PR 307. | Questions from checkers; questions across cards. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author that writes `QUESTION.json` parks its card in work, the question reaches the Inbox and the card drawer, and the answer resumes the author at the same round with the answer and its earlier outputs (`services/api/test/questions.test.ts`). The board groups cards by agent (`apps/web/src/lib/council.test.ts`, `apps/web/src/features/board/board.test.tsx`). Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
