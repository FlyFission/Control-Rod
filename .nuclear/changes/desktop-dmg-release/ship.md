# Ship: Downloadable, signed macOS app

Release decision: **waiting on the owner's recorded yes for `.github/workflows/desktop-dmg.yml`.**

## Signature

Pending. The question to the sole maintainer names this pull request and `.github/workflows/desktop-dmg.yml`.

## Rollback and monitoring

- Rollback: revert the merge. Builds return to ad-hoc only, and no data is involved.
- Monitoring: the first release run's "Check the signature" step should say that Gatekeeper accepts the app.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`macSigning()` signs ad-hoc with no certificate and with a Developer ID under the hardened runtime when `CSC_LINK` or `CSC_NAME` is set, with the entitlements file in place (`apps/desktop/test/packaging.test.ts`). Once the owner signs off on `.github/workflows/desktop-dmg.yml`, its pull request run builds an ad-hoc .dmg on both Mac runners. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
