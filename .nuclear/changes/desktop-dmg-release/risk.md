# Risk: Downloadable, signed macOS app

- R-01: Signing secrets leak to untrusted code. Mitigated: the workflow passes the secrets only when a release tag is being built, never on a pull request. Fork pull requests get no secrets from GitHub either way. Keychain auto-discovery is off, so only `CSC_LINK` is used.
- R-02: The hardened runtime blocks V8 or PostgreSQL. Mitigated: the entitlements allow JIT and unsigned executable memory, and disable library validation, for the app and every program it starts.
- R-03: The notarization credentials are wrong or missing. electron-builder then fails the release build with Apple's message, or skips notarization. Either way the run log says so, and `spctl` in the workflow reports whether Gatekeeper accepts the app.
- R-04: Account details end up in the public repository. Mitigated: the certificate, team id and Apple ID live only in Actions secrets. `tools/check_public_claims.py` runs as usual.
- Trust surface: `.github/workflows/desktop-dmg.yml` touches `.github/` and needs the sole maintainer's recorded yes, which names this pull request and the path, before it is added.

## Selected mode

- **Mode:** Standard
- Basis: build and packaging only. There is no runtime, kernel, policy or spec change, and a revert undoes it.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`macSigning()` signs ad-hoc with no certificate and with a Developer ID under the hardened runtime when `CSC_LINK` or `CSC_NAME` is set, with the entitlements file in place (`apps/desktop/test/packaging.test.ts`). Once the owner signs off on `.github/workflows/desktop-dmg.yml`, its pull request run builds an ad-hoc .dmg on both Mac runners. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
