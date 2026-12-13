# Risk: A question nobody answers takes the agent's own suggestion

- R-01: Control Rod answers a question the person wanted to answer. Only with the agent's own recommended option, only after the wait, only where the owner's signing policy already lets cards start on their own (`policyReleasesNow`), never with three-way communication on or on a card a person released by hand. The card says so and the person can send it back with another answer.
- R-02: high-consequence work decided without a person. Safety and material grade are refused by an explicit `highConsequence` check and again by `governingPolicy` (routine work only: no nuclear-grade, no restricted lane).
- R-03: the record reads as a person's answer. The event's actor is the system and `by_policy` names the rule, wait and policy; the brief and the card say it was not a person.
- R-04: double answer when a person answers as the sweep runs. Both go through `answerQuestionTx` under the package row lock; the second finds no open question and is refused (409 for the person, skipped by the sweep). Tested.
- R-05: SCRAM. The answer path enters the SCRAM gate and refuses a held package; the sweep skips it.
- R-06: a stale question. The rule re-reads the open question for the package's latest run at its current revision inside the transaction.

## Selected mode

- **Mode:** Standard
- Basis: server rule bounded by existing policy checks, one optional view field in the contract, reversible by revert or by `CONTROLROD_QUESTION_TIMEOUT_SECONDS=0`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When an author's question carries a recommended option and nobody answers within the wait (default 10 minutes, `CONTROLROD_QUESTION_TIMEOUT_SECONDS`, 0 turns it off), Control Rod answers with that option through the same answer path a person uses, on the record as the system actor with `by_policy`, and the card says "Took the agent's suggestion". Never without a recommended option, never on safety or material grade or other non-routine work, never with three-way communication on or on a card a person released by hand, never without a signing policy that lets cards start on their own. A person's answer racing the sweep wins once. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
