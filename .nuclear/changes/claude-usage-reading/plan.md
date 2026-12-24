# Plan: A Claude usage limit holds the card until it resets, on Claude Code 2.1.346

1. `parseClaudeRateLimit` in `daemon/internal/runner/usage.go`: fall back to `unifiedWindows[rateLimitType]`; a rejected event with no utilization reads as 100.
2. Table cases in `daemon/internal/runner/usage_test.go` `TestParseClaudeRateLimit`: the 2.1.346 allowed and rejected lines as the CLI wrote them, top-level precedence, rejected with no utilization, and a window other than the named one ignored.
3. `go vet`, `gofmt`, the runner package tests; the autonomy harness for `author-quota-short` and `author-quota-day`, before and after.
4. PR, review, merge on the owner's recorded yes for `daemon/internal/runner/`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The daemon reads Claude Code 2.1.346's rate_limit_event (reading under `rate_limit_info.unifiedWindows.<rateLimitType>`) as well as the older top-level shape, so a 429 with a reset becomes a used-up window on the next claim and the card is held with its reset time, not failed twice. Runner unit tests pass; the autonomy harness scenarios `author-quota-short` (finish after the reset) and `author-quota-day` (one named stop with the reset time) pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
