# Basis: A question nobody answers takes the agent's own suggestion

**Change slug:** `question-timeout`
**Owner:** Ben Huffer
**Date:** 2026-12-13
**Status:** Built, for owner review.

## Mission / need

The autonomy harness (`tools/autonomy-harness`, scenario `agent-asks-question`) measured it: an author that writes `QUESTION.json` with a recommended option parks the card on the person indefinitely (Dec 12-13: 3 of 6 cards on the owner's machine). This changes what Control Rod may do on its own (it answers for the person), so it needs this record.

## Proposal

1. `services/api/src/question-timeout.ts` `answerOverdueQuestions`: on the lost-run sweep's 15 s timer (`app.ts`; no OS cron), find open questions with a recommended option that have waited the timeout, and answer each with its recommendation through `answerQuestionTx` (`work.ts`, the person's answer path split out so both share one transaction: package lock, SCRAM gate and hold, open-question check, `package.answer` event, next author run at the same round).
2. Every rule is checked again inside that transaction, under the package lock: the question still open and still recommending that option, waited at least the timeout, not high-consequence (`authority.ts` `highConsequence`), not released by a person (`releasedByPerson`), and `governingPolicy` exists (routine work: not nuclear-grade, routine lane, not safety/material) and `policyReleasesNow` (release is automatic: three-way communication off, signer valid).
3. The event is by the system actor (`control-plane`) and carries `by_policy`: the rule, the wait, the timeout and `policyRef` of the governing policy.
4. The author's next brief says it plainly: "## Your question was answered with your recommendation" and "Nobody answered within 10 minutes, so Control Rod took your own recommendation: **X**. The owner can still change it." Earlier answers keep their place in later briefs.
5. The package view gains `policy_answer` (spec/api.tsp `PolicyAnswer`, regenerated). The board drawer says "Took the agent's suggestion: X. You can change it." and, where Send back is open to the person, each other option opens Send back with that answer as the note.
6. The wait: `CONTROLROD_QUESTION_TIMEOUT_SECONDS` (default 600, 0 off) read by `server.ts`; `AppOptions.questionTimeoutSeconds`. Ten minutes: a person at the board sees and answers in seconds from the Inbox; a person away for longer gets a finished card instead of a parked one. No per-project setting: projects carry no such setting today and adding one is a contract change for a knob nobody has asked for; it is a follow-up if wanted.

## Amendment: restarts and sleep (2026-12-21)

On 2026-12-16 a restart on the owner's Mac answered 17 open questions at once, because the wait was measured from when each question was asked, including the days Control Rod was closed. Now the wait counts only time Control Rod watched for answers (`QuestionWatch` in `question-timeout.ts`, ticked by the `app.ts` timer): time before this start and time asleep do not count, a question with more than five minutes unwatched (`MAX_UNWATCHED_SECONDS`) is left for the person, and one pass answers at most three (`ANSWERS_PER_PASS`). An update's restart of a minute or two still lets a question be answered, a little later. Authoring agent's choice, open to the owner.

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Questions should not hold a card the person told an agent to do. | "people just want to tell an agent to do something and not get questioned" | 2026-12-13, relayed in the swarm lead's brief to this lane | Answer a recommended question by policy after a wait, so the card goes on; it stops once at review so the person can change the answer. | Removing the person's own answer. |
| D2 | Asking the person is opt-in. | none: authoring agent's choice, open to the owner | 2026-12-13, this lane (the lead's brief relays, not in the owner's exact words, that anything that questions the user is opt-in and off by default) | Three-way communication on, or a card released by hand, means the person asked to be asked: never answered for them. | Changing what three-way does elsewhere. |
| D3 | Default wait of 10 minutes, set by environment, 0 off. | none: authoring agent's choice, open to the owner | 2026-12-13, this lane | See proposal item 6. | A per-project setting. |

## Out of scope

Per-project wait; reopening a policy answer while the next author run is already working (the person changes it by sending the card back); `kernel/`, `policies/`, the runner and ADRs untouched. `spec/` gains one optional view field.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When an author's question carries a recommended option and nobody answers within the wait (default 10 minutes, `CONTROLROD_QUESTION_TIMEOUT_SECONDS`, 0 turns it off), Control Rod answers with that option through the same answer path a person uses, on the record as the system actor with `by_policy`, and the card says "Took the agent's suggestion". Never without a recommended option, never on safety or material grade or other non-routine work, never with three-way communication on or on a card a person released by hand, never without a signing policy that lets cards start on their own. A person's answer racing the sweep wins once. A card whose answer was taken by policy is never accepted by policy: it stops at review with the answer shown and Send back offered. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
