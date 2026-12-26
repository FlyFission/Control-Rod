# Ship: The autonomy harness runs in CI on pull requests that touch the card loop

Release decision: **pending**. This changes a trust surface, `.github/workflows/autonomy.yml`; merge needs the owner's recorded yes.

## Signature

| Field | Entry |
|---|---|
| Decision | Merge PR 515: autonomy harness job on pull requests (.github/workflows/autonomy.yml) |
| Question | Decision card "Yes to PR 515 changing: daemon/internal/runner/ (daemon, readiness, setup, tests_baseline, tests_baseline_test, tests_gate, usage, usage_test .go), daemon/cmd/controlrod/ (main, readiness .go), scripts/cr.mjs, spec/ (work.tsp, api.tsp, generated/**), .github/workflows/autonomy.yml?" (thread "Design the engineering swarm program") |
| Answer | Ben Huffer pressed "Yes, change those files" |
| Given | 2026-12-14T16:00:12Z |
| Head when asked | `3c8fbbe` |
| Later changes | `b1f4bad` (daemon/internal/runner/tests_baseline.go: runtimes in the base-check key resolved through version-manager shims), `c05bed8` (.github/workflows/autonomy.yml keeps the harness exit status; tools/autonomy-harness/run.mjs real work path), a merge of main, this Signature table, and .github/workflows/autonomy.yml running macOS only when started by hand (its pull request runs reached the time limit) with the harness log kept; all within the files the card named |
| Limit | Covers PR 515; merged only on green CI |

- Rollback: delete the workflow file.
- Monitoring after merge: the job's summary table on each card-loop pull request.
- Limits: the macOS path has not run before this PR; the checker is the harness's scripted runtime, not a second vendor.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`.github/workflows/autonomy.yml` runs `tools/autonomy-harness` on ubuntu-24.04 for pull requests that touch the card loop, and on ubuntu-24.04 and macos-15 when started by hand, with no timer, no secret and no model spend. The Linux job fails when fewer than 85% of cards meet their expected outcome; the macOS job runs only by hand and reports without blocking until its first run passes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
