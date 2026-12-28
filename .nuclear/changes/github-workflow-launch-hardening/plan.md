# Plan: GitHub workflow launch hardening, release SBOM attachment, and PR template

1. Create this change record under `.nuclear/changes/github-workflow-launch-hardening/`.
2. Update `.github/workflows/pages.yml` `on.push.paths` to include `"scripts/install.sh"` and `"apps/web/public/favicon.svg"`.
3. Update `.github/workflows/ci.yml` `web-e2e` job to pass `persist-credentials: false` to `actions/checkout` and `version: 2026.12.0` to `jdx/mise-action`.
4. Update `.github/workflows/desktop-installers.yml` `attach` job to check out `needs.resolve.outputs.sha` (`persist-credentials: false`), generate `control-rod-sbom.cdx.json` with `anchore/sbom-action@dfcb83b97731532d72be422cbc51ee64adb6fd56` and `syft-version: v1.54.0` (`upload-artifact: false`, `upload-release-assets: false`), set `shopt -s nullglob`, include `control-rod-sbom.cdx.json` in `SHA256SUMS`, and upload all assets with `--clobber`.
5. Update `.github/pull_request_template.md` to include Summary, Linked issue (`Closes #`), Trust surface & change record, Agent disclosure, and Verification / Evidence.
6. Run YAML syntax validation, `tools/check_workflow_timeouts.py`, `.ng/tools/ng.py validate --strict-custody`, `tools/check_owner_decisions.py`, `tools/check_evidence_manifest.py`, and `tools/check_public_claims.py`, and record results in `verification.md`.
7. Open a draft PR and await CI and sole-maintainer sign-off on the PR head before merge.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

All four `.github/` files are updated, all workflows parse as valid YAML with bounded timeouts, the change record passes `--strict-custody` and repo checks, CI passes on the draft PR, and the owner records sign-off before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
