# Basis: GitHub workflow launch hardening, release SBOM attachment, and PR template

**Change slug:** `github-workflow-launch-hardening`
**Owner:** Ben Huffer
**Date:** 2026-12-27
**Status:** Proposed; awaiting sole-maintainer sign-off on the opened PR head.

## Mission / need

Pre-launch hardening of the `/.github/` trust surface to close four gaps:

1. `.github/workflows/pages.yml` does not trigger a Pages rebuild when `scripts/install.sh` or `apps/web/public/favicon.svg` changes, even though `site/prepare-assets.mjs` copies `apps/web/public/favicon.svg` and the site references `scripts/install.sh`.
2. `.github/workflows/ci.yml`'s `web-e2e` job omits `persist-credentials: false` on `actions/checkout` and omits `version: 2026.12.0` on `jdx/mise-action`, diverging from every other job in `ci.yml`.
3. `.github/workflows/desktop-installers.yml`'s `attach` job expands `files=(*.dmg *.exe *.AppImage *.deb)` without `shopt -s nullglob` (so unmatched globs could inflate the count with literal patterns) and does not generate or attach a CycloneDX SBOM (`control-rod-sbom.cdx.json`) alongside the installers and `SHA256SUMS`.
4. `.github/pull_request_template.md` (existing lowercase template) omits the linked issue (`Closes #`) and agent disclosure fields required by `docs/collaboration.md` (lines 12 and 54).

Because every file lives under `/.github/`, this change touches a trust surface listed in `.github/CODEOWNERS` and requires a change record and sole-maintainer sign-off before merge.

## Proposal

1. Add `"scripts/install.sh"` and `"apps/web/public/favicon.svg"` to `on.push.paths` in `.github/workflows/pages.yml`.
2. Add `persist-credentials: false` to `actions/checkout` and `version: 2026.12.0` to `jdx/mise-action` in the `web-e2e` job of `.github/workflows/ci.yml`.
3. In `.github/workflows/desktop-installers.yml`'s `attach` job:
   - Check out `needs.resolve.outputs.sha` with `persist-credentials: false`.
   - Generate `control-rod-sbom.cdx.json` via the exact SHA-pinned `anchore/sbom-action@dfcb83b97731532d72be422cbc51ee64adb6fd56` (`v0.24.4`) with `format: cyclonedx-json`, `syft-version: v1.54.0`, `upload-artifact: false`, `upload-release-assets: false`.
   - Enable `shopt -s nullglob` before `files=(*.dmg *.exe *.AppImage *.deb)`.
   - Include `control-rod-sbom.cdx.json` in `SHA256SUMS` and upload `"${files[@]}" control-rod-sbom.cdx.json SHA256SUMS --clobber` to the release, asserting at least 9 attached assets.
4. Update the existing `.github/pull_request_template.md` (avoiding a case-insensitive filename collision with a second uppercase `.github/PULL_REQUEST_TEMPLATE.md` on macOS/Windows) to cover Summary, Linked issue (`Closes #`), Trust surface & change record, Agent disclosure, and Verification / Evidence.

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Authorize implementing the launch-hardening changes to `.github/workflows/pages.yml`, `.github/workflows/ci.yml`, `.github/workflows/desktop-installers.yml`, and the PR template. | "Yes to all" | 2026-12-27, in the chat session | Authorizes implementing the four `.github/` changes in a draft PR with this change record (updating the existing `.github/pull_request_template.md` rather than adding a case-colliding `.github/PULL_REQUEST_TEMPLATE.md`). | Final sole-maintainer sign-off on the opened PR head and merging to `main` (see `ship.md`). |

## Out of scope

Any other workflow, action version bump, release signing secret, or CODEOWNERS change.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

All four `.github/` files are updated, all workflows parse as valid YAML with bounded timeouts, the change record passes `--strict-custody` and repo checks, CI passes on the draft PR, and the owner records sign-off before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
