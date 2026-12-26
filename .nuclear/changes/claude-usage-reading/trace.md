# Trace: A Claude usage limit holds the card until it resets, on Claude Code 2.1.346

| Need | Code | Test |
| --- | --- | --- |
| 2.1.346 allowed event read | `usage.go` parseClaudeRateLimit | `usage_test.go` TestParseClaudeRateLimit "2.1.346 allowed" |
| 2.1.346 rejected (429) event read as used up | same | "2.1.346 rejected (429)"; harness `author-quota-short` |
| Older top-level shape unchanged, and wins | same | existing cases "fraction", "percent", "clamped", "negative"; "top-level wins" |
| A refusal with no number still counts | same | "rejected, no utilization" |
| Only the named window is read | same | "other window only" |
| The card waits, says the reset, and resumes | API `exhaustedAgents`, `usageHoldReason` (unchanged) | harness `author-quota-short` (finish), `author-quota-day` (named stop) |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The daemon reads Claude Code 2.1.346's rate_limit_event (reading under `rate_limit_info.unifiedWindows.<rateLimitType>`) as well as the older top-level shape, so a 429 with a reset becomes a used-up window on the next claim and the card is held with its reset time, not failed twice. Runner unit tests pass; the autonomy harness scenarios `author-quota-short` (finish after the reset) and `author-quota-day` (one named stop with the reset time) pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
