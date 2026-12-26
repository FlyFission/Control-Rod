# Plan: A question nobody answers takes the agent's own suggestion

1. `answerQuestionTx` split out of `answerQuestion` in `work.ts` (no behavior change for a person); `question-timeout.ts`; catalog entry `run.answer-question-by-policy`; timer in `app.ts`; env in `server.ts`.
2. `questions.ts`: `by_policy` read back, brief words, `policyAnswerOf` for the view. `spec/api.tsp` `PolicyAnswer`, regenerated.
3. Web: `PolicyAnswerNote` in the board drawer.
4. Harness: the scripted author also reads the policy heading; the scenario's API gets a short wait (`apiEnv`).
5. `work.ts` autoDecide: no accept by policy after a policy answer (`decision.auto-skipped`, `policy-answer`). First pass filtered to answerable questions, skip list for refusals, overlapping passes shared (review fixes).
6. Tests, typecheck, harness scenario.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When an author's question carries a recommended option and nobody answers within the wait (default 10 minutes, `CONTROLROD_QUESTION_TIMEOUT_SECONDS`, 0 turns it off), Control Rod answers with that option through the same answer path a person uses, on the record as the system actor with `by_policy`, and the card says "Took the agent's suggestion". Never without a recommended option, never on safety or material grade or other non-routine work, never with three-way communication on or on a card a person released by hand, never without a signing policy that lets cards start on their own. A person's answer racing the sweep wins once. A card whose answer was taken by policy is never accepted by policy: it stops at review with the answer shown and Send back offered. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
