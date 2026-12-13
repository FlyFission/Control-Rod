# Ship: A question nobody answers takes the agent's own suggestion

Release decision: **deferred**. Merge needs the owner's yes (this changes what Control Rod may do on its own and touches `spec/`).

- Rollback: revert the merge, or set `CONTROLROD_QUESTION_TIMEOUT_SECONDS=0` to turn policy answers off. No data or migration; answers already given stay on the record.
- Monitoring after merge: on the owner's Mac, a card whose author asks with a recommendation finishes about 10 minutes later; the card says "Took the agent's suggestion"; the `package.answer` event's actor is the system with `by_policy`.
- Limits: tested with the fake runtime and the harness's scripted provider on Linux. Under an accept-by-policy project the card can be accepted before the person sees the note, so Send back is no longer offered; the note stays on the card. No per-project wait.

## Signature

| Signer | Decision | Date | Where recorded |
|---|---|---|---|
| | | | |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When an author's question carries a recommended option and nobody answers within the wait (default 10 minutes, `CONTROLROD_QUESTION_TIMEOUT_SECONDS`, 0 turns it off), Control Rod answers with that option through the same answer path a person uses, on the record as the system actor with `by_policy`, and the card says "Took the agent's suggestion". Never without a recommended option, never on safety or material grade or other non-routine work, never with three-way communication on or on a card a person released by hand, never without a signing policy that lets cards start on their own. A person's answer racing the sweep wins once. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
