# Trace: A question nobody answers takes the agent's own suggestion

| Need | Code | Test |
| --- | --- | --- |
| Wait from env, default 600, 0 off | `question-timeout.ts` questionTimeoutFrom | `question-timeout.test.ts` "is ten minutes unless ..." |
| Answered after the wait, not before, resumes like a person's answer | `question-timeout.ts`, `work.ts` answerQuestionTx | "waits the whole timeout, then takes the recommendation ..." |
| Audit records the policy actor and rule | same | same (actor system, `by_policy`) |
| Not without a recommended option | `question-timeout.ts` | "never answers a question with no recommended option" |
| Not high-consequence | `question-timeout.ts`, `signing-policy.ts` routinePackage | "never answers on high-consequence work" |
| Not with three-way on, not when released by hand | `question-timeout.ts` | "never answers when three-way communication is on ..." |
| Idempotent; a racing person's answer wins once | `work.ts` answerQuestionTx (package lock) | "leaves a question a person answered first alone ..." |
| Not accepted by policy after a policy answer; stops at review | `work.ts` autoDecide (`policy-answer`) | "waits the whole timeout ..." (check passes, no accept, auto-skipped) |
| Unanswerable questions never crowd out an answerable one; refused ones take no lock | `question-timeout.ts` first pass and skip list | "is not crowded out ...", "never answers on high-consequence work" (row held) |
| Time closed or asleep does not count; long breaks leave the question for the person | `question-timeout.ts` QuestionWatch, `app.ts` timer tick | "counts only time Control Rod was up ...", "does not count time the computer slept", "leaves questions from before a long break ..." |
| No burst of answers in one pass | `question-timeout.ts` ANSWERS_PER_PASS | "answers a few questions a pass, never a burst" |
| Card says it and offers another answer | `PolicyAnswerNote.tsx` | `policy-answer-note.test.tsx` |
| Harness scenario answers by policy and stops once at review | `question-timeout.ts` | `tools/autonomy-harness` agent-asks-question (see verification) |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When an author's question carries a recommended option and nobody answers within the wait (default 10 minutes, `CONTROLROD_QUESTION_TIMEOUT_SECONDS`, 0 turns it off), Control Rod answers with that option through the same answer path a person uses, on the record as the system actor with `by_policy`, and the card says "Took the agent's suggestion". Never without a recommended option, never on safety or material grade or other non-routine work, never with three-way communication on or on a card a person released by hand, never without a signing policy that lets cards start on their own. A person's answer racing the sweep wins once. A card whose answer was taken by policy is never accepted by policy: it stops at review with the answer shown and Send back offered. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
