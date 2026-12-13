# Ship: A Claude usage limit holds the card until it resets, on Claude Code 2.1.346

Release decision: **pending**. This changes a trust surface, `daemon/internal/runner/` (`usage.go` and `usage_test.go` only); merge needs the owner's recorded yes.

## Signature

| Field | Entry |
|---|---|
| Decision | deferred: the owner has not been asked yet |
| Question | deferred: the owner has not been asked yet |
| Answer | deferred: the owner has not been asked yet |
| When and where | deferred: the owner has not been asked yet |
| Head when asked | deferred: the owner has not been asked yet |

- Rollback: revert the merge. No data, route or migration; the usage cache file holds the same fields.
- Monitoring after merge: on a real machine signed in to Claude Code 2.1.346 or later, the control room shows Claude's five-hour reading (it showed none before); a card that meets the limit shows "queued / usage limit" with the reset time and starts on its own after it.
- Limits: measured against the harness's scripted provider, whose headers follow the real API's; not yet against a real used-up subscription. A limit hit by the one automatic retry itself still waits on a person (follow-up in the basis).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The daemon reads Claude Code 2.1.346's rate_limit_event (reading under `rate_limit_info.unifiedWindows.<rateLimitType>`) as well as the older top-level shape, so a 429 with a reset becomes a used-up window on the next claim and the card is held with its reset time, not failed twice. Runner unit tests pass; the autonomy harness scenarios `author-quota-short` (finish after the reset) and `author-quota-day` (one named stop with the reset time) pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
