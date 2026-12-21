# Risk: A question nobody answers takes the agent's own suggestion

- R-01: Control Rod answers a question the person wanted to answer. Only with the agent's own recommended option, only after the wait, only where the owner's signing policy already lets cards start on their own (`policyReleasesNow`), never with three-way communication on or on a card a person released by hand. The card says so and the person can send it back with another answer: a pass built on that answer is not accepted by policy, even under Light (`autoDecide` records `decision.auto-skipped`, reason `policy-answer`), so the card stops at review with the note and Send back.
- R-02: high-consequence work decided without a person. Safety and material grade are refused by an explicit `highConsequence` check and again by `governingPolicy` (routine work only: no nuclear-grade, no restricted lane).
- R-03: the record reads as a person's answer. The event's actor is the system and `by_policy` names the rule, wait and policy; the brief and the card say it was not a person.
- R-04: double answer when a person answers as the sweep runs. Both go through `answerQuestionTx` under the package row lock; the second finds no open question and is refused (409 for the person, skipped by the sweep). Tested.
- R-05: SCRAM. The answer path enters the SCRAM gate and refuses a held package; the sweep skips it.
- R-07: a sweep that never reaches an answerable question, or holds locks for nothing. The first pass reads only questions asked at the card's current revision by its latest run there, driven from cards in work through the `events_subject_type` index; a question the rule refused is not tried again (no package lock) until the card's policy id or version changes; overlapping passes share one. Tested with 30 unanswerable questions ahead of one answerable one, and with the package row held during a sweep.
- R-08: a restart or a wake from sleep answers a pile of old questions at once (Dec 16 on the owner's Mac: 17 answered on one restart, each starting an author run that hit a usage limit). The wait counts only time this process watched for answers (`QuestionWatch`: nothing before it started, nothing across a timer tick more than a minute late); a question with more than five minutes unwatched stays for the person; one pass answers at most three questions. Tested.
- R-06: a stale question. The rule re-reads the open question for the package's latest run at its current revision inside the transaction.

## Selected mode

- **Mode:** Standard
- Basis: server rule bounded by existing policy checks, one optional view field in the contract, reversible by revert or by `CONTROLROD_QUESTION_TIMEOUT_SECONDS=0`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When an author's question carries a recommended option and nobody answers within the wait (default 10 minutes, `CONTROLROD_QUESTION_TIMEOUT_SECONDS`, 0 turns it off), Control Rod answers with that option through the same answer path a person uses, on the record as the system actor with `by_policy`, and the card says "Took the agent's suggestion". Never without a recommended option, never on safety or material grade or other non-routine work, never with three-way communication on or on a card a person released by hand, never without a signing policy that lets cards start on their own. A person's answer racing the sweep wins once. A card whose answer was taken by policy is never accepted by policy: it stops at review with the answer shown and Send back offered. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
