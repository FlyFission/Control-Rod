# Risk: The autonomy harness runs in CI on pull requests that touch the card loop

- R-01: the job blocks unrelated work with a flaky fault. It runs only for card-loop paths; the gate is 85% of expected outcomes, not 100%; the macOS job cannot block until proven.
- R-02: the job runs with sudo on the runner. Linux confines its changes to a private mount and network namespace; macOS edits are undone on exit and refused unless `CI=true`. Runners are disposable.
- R-03: a trust-surface edit that could leak secrets. The workflow uses no secret, `permissions: contents: read`, `persist-credentials: false`, and pinned action commits.

## Selected mode

- **Mode:** Standard
- Basis: one new CI job, read-only permissions, reversible by deleting the file.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`.github/workflows/autonomy.yml` runs `tools/autonomy-harness` on ubuntu-24.04 for pull requests that touch the card loop, and on ubuntu-24.04 and macos-15 when started by hand, with no timer, no secret and no model spend. The Linux job fails when fewer than 85% of cards meet their expected outcome; the macOS job runs only by hand and reports without blocking until its first run passes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
