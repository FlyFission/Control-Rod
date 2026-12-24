# Risk: A Claude usage limit holds the card until it resets, on Claude Code 2.1.346

- R-01: a reading read wrong holds cards that could run. Only a whole-subscription window whose status is `rejected` (or 100 percent with no status) and whose reset is still ahead holds anything (`exhaustedAgents`, unchanged); the hold lifts on its own at the reset. Precedence keeps the older top-level shape read exactly as before (existing table cases unchanged and passing).
- R-02: a refusal with no number dropped again by a later CLI shape. A `rejected` status alone now reads as 100 percent.
- R-03: a trust-surface edit. The change is in the stream parser only: no sandbox, launch, environment or egress code is touched. The parser reads percentages, reset times and a status; it never reads or sends a token.
- R-04: a long wait looks like a failure. Unchanged and now reachable: the held run says "Claude's usage limit is used up. This card starts on its own when it resets, at HH:MM UTC on YYYY-MM-DD." (`usageHoldReason`).

## Selected mode

- **Mode:** Standard
- Basis: a parser fallback in one function, covered by table tests and an end-to-end harness scenario, no contract change, reversible by revert.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The daemon reads Claude Code 2.1.346's rate_limit_event (reading under `rate_limit_info.unifiedWindows.<rateLimitType>`) as well as the older top-level shape, so a 429 with a reset becomes a used-up window on the next claim and the card is held with its reset time, not failed twice. Runner unit tests pass; the autonomy harness scenarios `author-quota-short` (finish after the reset) and `author-quota-day` (one named stop with the reset time) pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
