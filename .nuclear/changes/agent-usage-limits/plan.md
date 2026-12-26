# Plan: Know when Antigravity or Grok has used up its limit

1. `limit_notice.go` with table tests; `TurnErrorOf` and `runFailKind`.
2. Spec value; regenerate.
3. API retry kind and words; web words.
4. Replace the hand-written sample lines with a real one of each when a run log holds it.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run that Antigravity or Grok ends with a usage limit and a reset time marks that agent used up until then, says so on the card, and queues the run again once. A limit without a reset time gives plain words only. Tool output and model text never mark an agent.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
