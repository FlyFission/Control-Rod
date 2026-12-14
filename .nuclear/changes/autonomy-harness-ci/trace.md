# Trace: The autonomy harness runs in CI on pull requests that touch the card loop

| Need | Code | Test |
| --- | --- | --- |
| Runs on card-loop pull requests and by hand, no timer | `.github/workflows/autonomy.yml` `on:` | this PR's own run |
| Gate on expected outcomes | `run.mjs` `--gate expected` | this PR's Linux job |
| macOS reports without blocking | `continue-on-error` for macos-15 | this PR's macOS job |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`.github/workflows/autonomy.yml` runs `tools/autonomy-harness` on ubuntu-24.04 for pull requests that touch the card loop, and on ubuntu-24.04 and macos-15 when started by hand, with no timer, no secret and no model spend. The Linux job fails when fewer than 85% of cards meet their expected outcome; the macOS job runs only by hand and reports without blocking until its first run passes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
