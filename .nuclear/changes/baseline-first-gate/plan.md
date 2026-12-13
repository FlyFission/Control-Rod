# Plan: Baseline-first test gate and card readiness

1. spec/work.tsp: `FailureKind` adds `env-baseline`; `TestRun` adds optional `baseline` (`TestBaseline`: outcome, commit, cached). Regenerate (`pnpm spec`).
2. daemon/internal/runner/tests_baseline.go: environment key, kept results in the daemon home (TTL 7 days green, 30 minutes red or not-run, 256 entries, one lock per key), `testBase` (read kept, else run on a checkout that holds exactly its commit, then restore it), `baselineStops`, `withBaseline`, `testsLine`.
3. daemon.go: after setup and before the launch, an author in a checkout under a sandbox with setup on runs `testBase`; a stop becomes `errBaseline` (failure kind `env-baseline`) so nothing launches; the tests after the author carry the base and their log line says whether a failure was there before. `fencedTests` is shared by both runs.
4. tests_gate.go: the fence probe is `probeFence`, shared with readiness.
5. readiness.go: `CheckReadiness` (checkout rule, setup programs, test command and fence, kept base result). daemon/cmd/controlrod: `controlrod readiness [--dir DIR]`. scripts/cr.mjs: the full doctor prints it for the folder it was started from.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Before an author starts on a card in a checkout, the daemon runs the project's test command on the unchanged base commit in the same fence, or reads a fresh kept result for the same base and environment. A base that fails or cannot run stops the run before the author with failure kind `env-baseline` and a plain reason naming the base commit; nothing is launched. A passing base lets the author start, and the tests after the author carry the base result, so a failure the base also had is said to be there before the change. `controlrod readiness` (and the full `controlrod doctor`) reports the checkout rule, setup programs, test command and fence, and the kept base result for the current repository. Go tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
