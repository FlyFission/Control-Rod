# Trace: Downloadable, signed macOS app

| Need | Code | Test |
| --- | --- | --- |
| Optional Developer ID signing, ad-hoc by default | `apps/desktop/electron-builder.config.mjs` (`macSigning`) | `apps/desktop/test/packaging.test.ts` |
| Hardened runtime entitlements | `apps/desktop/assets/entitlements.mac.plist` | `apps/desktop/test/packaging.test.ts` |
| .dmg built on pull requests and attached to releases | `.github/workflows/desktop-dmg.yml` (after sign-off) | the workflow's own pull request run |
| Download and release instructions | `README.md`, `docs/desktop.md` | `tools/check_public_claims.py` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`macSigning()` signs ad-hoc with no certificate and with a Developer ID under the hardened runtime when `CSC_LINK` or `CSC_NAME` is set, with the entitlements file in place (`apps/desktop/test/packaging.test.ts`). Once the owner signs off on `.github/workflows/desktop-dmg.yml`, its pull request run builds an ad-hoc .dmg on both Mac runners. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
