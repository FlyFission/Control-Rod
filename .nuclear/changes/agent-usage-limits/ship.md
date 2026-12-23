# Ship: Know when Antigravity or Grok has used up its limit

Release decision: **waiting for the owner. It changes `daemon/internal/runner/` and `spec/`.**

- Rollback: revert the merge. No migration.
- Monitoring after merge: the first real limit from either agent shows whether its wording is recognised.
- Limits: no real agent has exercised this yet.

## Signature

None yet.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run that Antigravity or Grok ends with a usage limit and a reset time marks that agent used up until then, says so on the card, and queues the run again once. A limit without a reset time gives plain words only. Tool output and model text never mark an agent.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
