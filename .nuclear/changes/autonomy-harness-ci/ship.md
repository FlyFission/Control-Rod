# Ship: The autonomy harness runs in CI on pull requests that touch the card loop

Release decision: **pending**. This changes a trust surface, `.github/workflows/autonomy.yml`; merge needs the owner's recorded yes.

## Signature

| Field | Entry |
|---|---|
| Decision | deferred: the owner has not been asked yet |
| Question | deferred: the owner has not been asked yet |
| Answer | deferred: the owner has not been asked yet |
| When and where | deferred: the owner has not been asked yet |
| Head when asked | deferred: the owner has not been asked yet |

- Rollback: delete the workflow file.
- Monitoring after merge: the job's summary table on each card-loop pull request.
- Limits: the macOS path has not run before this PR; the checker is the harness's scripted runtime, not a second vendor.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`.github/workflows/autonomy.yml` runs `tools/autonomy-harness` on ubuntu-24.04 and macos-15 for pull requests that touch the card loop and by hand, with no timer, no secret and no model spend. The Linux job fails when fewer than 85% of cards meet their expected outcome; the macOS job reports without blocking until its first run passes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
