# Plan: Downloadable, signed macOS app

1. Add `macSigning()` and the entitlements file, with a test for both modes.
2. Update the README download section and `docs/desktop.md`, covering the release steps and the one-time Apple setup.
3. After the owner's recorded yes on this pull request, add `.github/workflows/desktop-dmg.yml` and check that the pull request run builds both .dmg files.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`macSigning()` signs ad-hoc with no certificate and with a Developer ID under the hardened runtime when `CSC_LINK` or `CSC_NAME` is set, with the entitlements file in place (`apps/desktop/test/packaging.test.ts`). Once the owner signs off on `.github/workflows/desktop-dmg.yml`, its pull request run builds an ad-hoc .dmg on both Mac runners. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
