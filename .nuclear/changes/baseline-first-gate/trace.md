# Trace: Baseline-first test gate and card readiness

| Need | Code | Test |
| --- | --- | --- |
| Passing base: author starts, tests carry the base | daemon.go execute, tests_baseline.go testBase, withBaseline | tests_baseline_test.go TestBaselineFirstGate "passing base, passing change" |
| Change breaks a passing base, said plainly | testsLine | TestBaselineFirstGate "change breaks a passing base"; TestTestsLineAgainstTheBase |
| Failing base stops before the author, typed, names the base | baselineStops, errBaseline, failKind | TestBaselineFirstGate "failing base stops before the author"; TestFailKindBaseline |
| Unrunnable base stops before the author | baselineStops | TestBaselineFirstGate "unrunnable base stops before the author" |
| Cache hit: no second base run, no author on a red base; later rounds read it | baselineStore, baselineKey | TestBaselineCacheHit |
| Red results rechecked sooner; store bounded | baselineRecord.fresh, put | TestBaselineStoreFreshness |
| Failures pre-existing on base reported as such | testsLine | TestTestsLineAgainstTheBase "failures pre-existing on base" |
| Base tests leave nothing in the author's change | restoreBase | TestBaselineFirstGate "files the base tests wrote are undone" |
| Readiness once per repository | readiness.go CheckReadiness, cmd/controlrod readiness.go, scripts/cr.mjs projectReadiness | TestCheckReadiness |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Before an author starts on a card in a checkout, the daemon runs the project's test command on the unchanged base commit in the same fence, or reads a fresh kept result for the same base and environment. A base that fails or cannot run stops the run before the author with failure kind `env-baseline` and a plain reason naming the base commit; nothing is launched. A passing base lets the author start, and the tests after the author carry the base result, so a failure the base also had is said to be there before the change. `controlrod readiness` (and the full `controlrod doctor`) reports the checkout rule, setup programs, test command and fence, and the kept base result for the current repository. Go tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
