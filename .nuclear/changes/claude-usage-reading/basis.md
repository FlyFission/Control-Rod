# Basis: A Claude usage limit holds the card until it resets, on Claude Code 2.1.346

**Change slug:** `claude-usage-reading`
**Owner:** Ben Huffer
**Date:** 2026-12-13
**Status:** Built, for owner review. Touches a trust surface (`daemon/internal/runner/`); needs the owner's recorded yes before merge.

## Mission / need

The autonomy harness (`tools/autonomy-harness`, scenario `author-quota-short`, evidence P3 in its README) found that when the author's provider answers 429 with a reset two minutes away, the author run fails, the one automatic retry starts at once and fails the same way, and the card waits on a person with "author failed". The usage-window hold (#257, change record `usage-hold`) should have held the retry until the reset, but it never saw a used-up window.

Root cause, measured: Claude Code 2.1.346 writes its `rate_limit_event` as `{"rate_limit_info":{"status":"rejected","resetsAt":...,"rateLimitType":"five_hour","unifiedWindows":{"five_hour":{"utilization":1,"resetsAt":...,"status":"rejected"}}}}`, with no top-level `utilization`. `parseClaudeRateLimit` (`daemon/internal/runner/usage.go`) required a top-level `utilization` and so dropped every event, allowed and rejected alike. The daemon's claim reported `claude` with source `none` and no windows, `exhaustedAgents` found nothing, and the retry was claimed straight into the same 429. The run's own error text already named the limit (`turnerror.go` classifies it correctly); only the reading was lost.

## Proposal

1. `parseClaudeRateLimit`: also read the window named by `rateLimitType` under `unifiedWindows`, for utilization, reset and status, where the top-level fields are absent. Top-level fields still win (older CLIs).
2. A `rejected` event that carries no utilization anywhere reads as 100 percent, so a refusal is never dropped for want of a number.
3. Nothing else changes: the API's hold (`exhaustedAgents`, `usageHoldReason`), the author retry-once rule (`failure-kinds`) and the checker switch (`checker-switch-on-usage-limit`) work as they are once the reading arrives.

## Out of scope

The API (`services/api/src/work.ts`), `spec/`, `kernel/`, `policies/`, `scripts/`, `.github/`. Treating a usage-limit failure as not spending the once-per-chain author retry (a follow-up: today a limit hit by the retry itself still waits on a person). Recording the other windows `unifiedWindows` lists besides the one named by `rateLimitType`.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Fix the parser in the runner rather than infer a hold from the run's error text in the API. | none: authoring agent's choice, open to the owner | 2026-12-13, swarm lane `lane/quota` | The reading is lost in the daemon; the hold that depends on it already exists, so the smallest correct fix is where the reading is parsed. | Any API change; the signature for the runner edit (see ship.md). |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The daemon reads Claude Code 2.1.346's rate_limit_event (reading under `rate_limit_info.unifiedWindows.<rateLimitType>`) as well as the older top-level shape, so a 429 with a reset becomes a used-up window on the next claim and the card is held with its reset time, not failed twice. Runner unit tests pass; the autonomy harness scenarios `author-quota-short` (finish after the reset) and `author-quota-day` (one named stop with the reset time) pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
