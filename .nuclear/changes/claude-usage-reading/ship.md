# Ship: A Claude usage limit holds the card until it resets, on Claude Code 2.1.346

Release decision: **pending**. This changes a trust surface, `daemon/internal/runner/` (`usage.go` and `usage_test.go` only); merge needs the owner's recorded yes.

## Signature

| Field | Entry |
|---|---|
| Decision | Merge PR 515: read Claude Code's rate_limit_event shape (daemon/internal/runner/usage.go) |
| Question | Decision card "Yes to PR 515 changing: daemon/internal/runner/ (daemon, readiness, setup, tests_baseline, tests_baseline_test, tests_gate, usage, usage_test .go), daemon/cmd/controlrod/ (main, readiness .go), scripts/cr.mjs, spec/ (work.tsp, api.tsp, generated/**), .github/workflows/autonomy.yml?" (thread "Design the engineering swarm program") |
| Answer | Ben Huffer pressed "Yes, change those files" |
| Given | 2026-12-14T16:00:12Z |
| Head when asked | `3c8fbbe` |
| Later changes | `b1f4bad` (daemon/internal/runner/tests_baseline.go: runtimes in the base-check key resolved through version-manager shims), `c05bed8` (.github/workflows/autonomy.yml keeps the harness exit status; tools/autonomy-harness/run.mjs real work path), a merge of main, this Signature table, and .github/workflows/autonomy.yml running macOS only when started by hand (its pull request runs reached the time limit) with the harness log kept; all within the files the card named |
| Limit | Covers PR 515; merged only on green CI |

- Rollback: revert the merge. No data, route or migration; the usage cache file holds the same fields.
- Monitoring after merge: on a real machine signed in to Claude Code 2.1.346 or later, the control room shows Claude's five-hour reading (it showed none before); a card that meets the limit shows "queued / usage limit" with the reset time and starts on its own after it.
- Limits: measured against the harness's scripted provider, whose headers follow the real API's; not yet against a real used-up subscription. A limit hit by the one automatic retry itself still waits on a person (follow-up in the basis).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The daemon reads Claude Code 2.1.346's rate_limit_event (reading under `rate_limit_info.unifiedWindows.<rateLimitType>`) as well as the older top-level shape, so a 429 with a reset becomes a used-up window on the next claim and the card is held with its reset time, not failed twice. Runner unit tests pass; the autonomy harness scenarios `author-quota-short` (finish after the reset) and `author-quota-day` (one named stop with the reset time) pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
