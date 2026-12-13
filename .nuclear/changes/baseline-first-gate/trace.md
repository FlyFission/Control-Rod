# Trace: Baseline-first test gate and card readiness

| Need | Code | Test |
| --- | --- | --- |
| Passing base: author starts, tests carry the base | daemon.go execute, tests_baseline.go testBase, withBaseline | tests_baseline_test.go TestBaselineFirstGate "passing base, passing change" |
| A failure on a passing base is said plainly, never blamed on the change; a kept base is dated and named by the card's commit | testsLine, testBase | TestBaselineFirstGate "failure on a passing base"; TestTestsLineAgainstTheBase; TestBaselineCacheHit "green base" |
| A real failure stops before the author, typed, names the base, kept | judgeBase, baselineStops, errBaseline, failKind | TestBaselineFirstGate "failing base stops before the author"; TestFailKindBaseline |
| A missing toolchain stops before the author, not kept | judgeBase, tests_gate.go RunTests environmental | TestBaselineFirstGate "unrunnable base stops before the author, kept nowhere" |
| A timeout or sandbox error is no base result: author starts, nothing kept | judgeBase, testBase | TestBaselineFirstGate "timeout is no base result", "a refused sandbox is no base result"; TestTestsLineAgainstTheBase (baselineStops loop) |
| A stopped run keeps nothing; a waiting card stops waiting with its run | testBase, baselineStore.hold | TestBaselineStopKeepsNothing |
| Base gets at most half the remaining time | testBase | TestBaselineBudget |
| Cache hit for another card; a rerun of the same card tests the base again; the stop says how to clear | baselineStore, baselineKey, testBase | TestBaselineCacheHit |
| Nothing kept after a setup step that did not install | setup.go setupDegraded, testBase | TestBaselineNotKeptAfterFailedSetup |
| Red results rechecked sooner; store bounded | baselineRecord.fresh, put | TestBaselineStoreFreshness |
| Two writers keep each other's entries | baselineStore.update (lock file) | TestBaselineStoreTwoWriters |
| Base tests leave nothing in the author's change; a failed restore has its own stop | restoreBase, testBase | TestBaselineRestoresTheCheckout |
| Readiness once per repository, under the author's default policy, by tree and command; --forget | readiness.go CheckReadiness, DefaultAuthorSandboxPolicy, ForgetBaselines, cmd/controlrod readiness.go, scripts/cr.mjs projectReadiness | TestCheckReadiness |
| The card says it in plain words with the daemon's reason; the API keeps the kind, does not retry it | apps/web/src/lib/plainError.ts, services/api/src/work.ts FAILURE_KINDS | plainError.test.ts "shows the daemon's own reason ..." and "has one plain sentence for each way a run can end"; web and API typecheck |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Before an author starts on a card in a checkout, the daemon runs the project's test command on the unchanged base commit in the same fence, or reads a fresh kept result for the same base and environment. A base whose tests really fail (an exit status), or that this computer's toolchain cannot run (a missing or hidden program, status 126 or 127, a package the offline sandbox could not fetch), stops the run before the author with failure kind `env-baseline` and a plain reason naming the base commit; nothing is launched. A timeout, a stop or a sandbox error is no base result: the author starts with a note and nothing is kept. Only passes and real failures are kept, never after a setup step that did not install; a rerun of the same card never reuses its own kept failure, and `controlrod readiness --forget` drops kept results. A passing base lets the author start, and the tests after the author carry the base result, so a failure after the author is said to be on a base that passed, without claiming the change caused it. The card shows the daemon's reason. `controlrod readiness` (and the full `controlrod doctor`) reports the checkout rule, setup programs, test command and fence under the author's default policy, and the newest kept base result for the current tree and command. Go tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
