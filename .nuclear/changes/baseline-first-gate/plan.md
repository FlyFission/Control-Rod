# Plan: Baseline-first test gate and card readiness

1. spec/work.tsp: `FailureKind` adds `env-baseline`; `TestRun` adds optional `baseline` (`TestBaseline`: outcome, commit, cached). Regenerate (`pnpm spec`).
2. daemon/internal/runner/tests_baseline.go: environment key (and the base tree), kept results in the daemon home (TTL 7 days green, 30 minutes red, 256 entries; read-modify-write under a lock file beside it), one waiting slot per key that gives up when the run stops, `judgeBase` (pass and real failure kept; a missing toolchain stops but is not kept; a timeout, stop or sandbox error is no base result), `testBase` (read kept, unless it is this card's own failure; else run on a checkout that holds exactly its commit, then restore it; keep nothing when this run's setup did not install), `baselineStops`, `withBaseline`, `testsLine`.
3. daemon.go: after setup and before the launch, an author in a checkout under a sandbox with setup on runs `testBase`; a stop becomes `errBaseline` (failure kind `env-baseline`) so nothing launches; a checkout the base tests changed and that cannot be restored stops with its own reason. The tests after the author carry the base (named by the card's commit) and their log line says the base passed, with the date of a kept result. `fencedTests` is shared by both runs. setup.go: `setupDegraded` reads PrepareCheckout's notes.
4. tests_gate.go: the fence probe is `probeFence`, shared with readiness; a not-run caused by the toolchain is marked (never sent).
5. readiness.go: `CheckReadiness` (checkout rule, setup programs, test command and fence under `DefaultAuthorSandboxPolicy`, the newest kept base result for the tree and command). daemon/cmd/controlrod: `controlrod readiness [--dir DIR] [--forget]`. scripts/cr.mjs: the full doctor prints it for the folder it was started from.
6. services/api/src/work.ts: `env-baseline` in `FAILURE_KINDS` (kept on the run, not retried). apps/web/src/lib/plainError.ts: `FAILURE_KIND_WORDS["env-baseline"]`, and a rule that shows the daemon's own reason (first sentence what happened, the rest what to do).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Before an author starts on a card in a checkout, the daemon runs the project's test command on the unchanged base commit in the same fence, or reads a fresh kept result for the same base and environment. A base whose tests really fail (an exit status), or that this computer's toolchain cannot run (a missing or hidden program, status 126 or 127, a package the offline sandbox could not fetch), stops the run before the author with failure kind `env-baseline` and a plain reason naming the base commit; nothing is launched. A timeout, a stop or a sandbox error is no base result: the author starts with a note and nothing is kept. Only passes and real failures are kept, never after a setup step that did not install; a rerun of the same card never reuses its own kept failure, and `controlrod readiness --forget` drops kept results. A passing base lets the author start, and the tests after the author carry the base result, so a failure after the author is said to be on a base that passed, without claiming the change caused it. The card shows the daemon's reason. `controlrod readiness` (and the full `controlrod doctor`) reports the checkout rule, setup programs, test command and fence under the author's default policy, and the newest kept base result for the current tree and command. Go tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
