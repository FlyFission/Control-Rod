# Verification: Downloadable, signed macOS app

- `@control-rod/desktop` `vitest run`: all passed, including the new signing-mode test.
- The real signing and notarization path can only run on a Mac with the owner's certificate. It is checked by the first release run of the workflow, which ends with `codesign --verify` and `spctl --assess`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`macSigning()` signs ad-hoc with no certificate and with a Developer ID under the hardened runtime when `CSC_LINK` or `CSC_NAME` is set, with the entitlements file in place (`apps/desktop/test/packaging.test.ts`). Once the owner signs off on `.github/workflows/desktop-dmg.yml`, its pull request run builds an ad-hoc .dmg on both Mac runners. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
