# Basis: Downloadable, signed macOS app

**Change slug:** `desktop-dmg-release`
**Owner:** Ben Huffer
**Date:** 2026-12-03
**Status:** In progress.

## Mission / need

The desktop app (`desktop-app`) builds only on the user's own Mac today. Most people will want to download it from the GitHub release page. A downloaded app is quarantined by macOS. Unless it carries a Developer ID signature and Apple's notarization ticket, the first open is blocked, and the user has to find **Open Anyway** in System Settings. That clashes with the simple, fail-proof first install the project wants.

## Proposal

1. `apps/desktop/electron-builder.config.mjs`: `macSigning()` chooses the signing from the environment.
   - With no certificate, the app stays ad-hoc signed exactly as before. Contributors with no Apple account keep building it.
   - With `CSC_LINK` or `CSC_NAME`, it is signed with that Developer ID under the hardened runtime, using `assets/entitlements.mac.plist`. electron-builder notarizes and staples when the Apple credentials are in the environment.
   - Nothing account-specific is kept in the repository.
2. `.github/workflows/desktop-dmg.yml`: a trust surface, added only after the owner's sign-off on this pull request.
   - Pull requests that touch the desktop build get an ad-hoc .dmg on an Apple Silicon Mac and on an Intel Mac. No secret is used.
   - A published release, or a run started by hand with a tag, builds the .dmg, signs and notarizes it when the secrets are set, and attaches it to the release.
   - There is no schedule.
3. The README and `docs/desktop.md` say where to download the app and how the release secrets are set.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
| --- | --- | --- | --- | --- | --- |
| D1 | Publish the macOS .dmg on GitHub. | "I'm good with a .dmg files on github" | 2026-12-03, project chat at 20:35 UTC | Build the .dmg in CI and attach it to GitHub releases. | Mac App Store, Homebrew cask, auto-update. |
| D2 | Use the existing Apple Developer account only where it adds real value. | "doesn't mean we have to use it unless it adds significant value" | 2026-12-03, project chat at 20:34 UTC, replying to his own "I have a $99/yr development account for FlyFission" | Sign and notarize only the downloaded release build, where it removes the Open Anyway step for every new user. Local and pull request builds stay ad-hoc, and signing stays optional. | New paid services; signing for Windows. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`macSigning()` signs ad-hoc with no certificate and with a Developer ID under the hardened runtime when `CSC_LINK` or `CSC_NAME` is set, with the entitlements file in place (`apps/desktop/test/packaging.test.ts`). Once the owner signs off on `.github/workflows/desktop-dmg.yml`, its pull request run builds an ad-hoc .dmg on both Mac runners. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
