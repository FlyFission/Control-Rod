# Basis: The autonomy harness runs in CI on pull requests that touch the card loop

**Change slug:** `autonomy-harness-ci`
**Owner:** Ben Huffer
**Date:** 2026-12-13
**Status:** Built, for owner review. Touches a trust surface (`.github/`); needs the owner's recorded yes before merge.

## Mission / need

Cards stopped on the owner's Mac for host and tooling faults that were found one at a time by hand. The autonomy harness (`tools/autonomy-harness`, merged without CI) runs the real card loop with injected faults and no model spend. Run in CI, it catches a regression in the card loop before merge instead of on the owner's machine.

## Proposal

1. New workflow `.github/workflows/autonomy.yml`: pull requests whose paths touch the daemon, `work.ts`, `prompt.ts`, the signing policy, questions, packs, the harness or this workflow; and `workflow_dispatch` with every fault. No `schedule` (the owner wants no timers).
2. Linux gates with `--gate expected --threshold 0.85`: the share of cards that met their expected outcome (a finish, or one true named stop). macOS uses `--mac-global` on a disposable runner and is `continue-on-error` until its first run passes.
3. `run.mjs` gains `--gate alone|expected`; the draft `ci-job.yml.example` is removed.

## Out of scope

Making the job a required check (main has no required checks). Real second-vendor checkers. The CODEOWNERS list.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | No timer: pull requests and Run workflow only. | none: authoring agent's choice, open to the owner | 2026-12-13, engineering program thread | The owner has asked for no cron jobs or timers in this project (Nov 21), so the draft's nightly cron is dropped. | Any schedule. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`.github/workflows/autonomy.yml` runs `tools/autonomy-harness` on ubuntu-24.04 for pull requests that touch the card loop, and on ubuntu-24.04 and macos-15 when started by hand, with no timer, no secret and no model spend. The Linux job fails when fewer than 85% of cards meet their expected outcome; the macOS job runs only by hand and reports without blocking until its first run passes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
