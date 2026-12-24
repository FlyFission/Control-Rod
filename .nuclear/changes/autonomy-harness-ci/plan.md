# Plan: The autonomy harness runs in CI on pull requests that touch the card loop

1. Add `.github/workflows/autonomy.yml` from the harness draft: no schedule, macOS non-blocking, `--gate expected`, threshold 0.85.
2. `tools/autonomy-harness/run.mjs`: `--gate`; README points at the live workflow.
3. The PR runs the workflow on itself (it touches the workflow and the daemon), which is the first CI evidence.
4. Merge on green with the owner's recorded yes for `.github/`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`.github/workflows/autonomy.yml` runs `tools/autonomy-harness` on ubuntu-24.04 for pull requests that touch the card loop, and on ubuntu-24.04 and macos-15 when started by hand, with no timer, no secret and no model spend. The Linux job fails when fewer than 85% of cards meet their expected outcome; the macOS job runs only by hand and reports without blocking until its first run passes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
