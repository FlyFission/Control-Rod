# Plan: the project's tests run before the model check

**Status:** Built.

1. Contract: `TestRun` in `spec/work.tsp`, `tests?` on `Run` and `Completion`; regenerate (`pnpm spec`). The claim protocol stays 1: a Job carries only a queued run, which never has a test record.
2. Daemon: choose the test command from the checkout; run it in the author command fence with no network, a time limit and the lease kept; record the result; report it on the completion and as a run log line.
3. API: store the record; failed sends the work back as a counted round with no pre-check; not run caps a pass at inconclusive; passed gives the checker `inputs/TESTS.json`.
4. Checker briefs: cite the record for what it shows only.
5. Web: one line on the drawer and the case view.
6. Follow-up (2026-12-12, risks R-07 and R-08): show the test command's toolchain and package caches again read-only in the fence (`tests_toolchain.go`); exit 126/127 and offline package managers are not run; no test command means no record; reasons clipped to the schema's 500 characters; the fence's "cannot be fenced" message no longer names Grok.
7. Tests for each class, then the Go suite (race on the runner and wire packages), the API suite and the web suite and typecheck.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

As in [basis](basis.md#exit-criteria).

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
