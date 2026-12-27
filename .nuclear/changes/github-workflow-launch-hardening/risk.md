# Risk: GitHub workflow launch hardening, release SBOM attachment, and PR template

- A YAML syntax or workflow logic error could break CI, GitHub Pages deploys, or desktop release attachment. Mitigation: validate YAML syntax of all modified workflows, run `tools/check_workflow_timeouts.py`, and exercise `ci.yml` on this PR.
- Generating the SBOM inside `desktop-installers.yml`'s `attach` job after downloading installer binaries could accidentally scan the binaries instead of the source tree, or double-upload via `anchore/sbom-action`. Mitigation: check out `needs.resolve.outputs.sha` with `persist-credentials: false`, generate the SBOM to `$RUNNER_TEMP/control-rod-sbom.cdx.json` before downloading installers, and explicitly set `upload-artifact: false` and `upload-release-assets: false`.
- Using an unpinned action or floating Syft version in the release job would weaken supply-chain integrity. Mitigation: reuse the exact SHA-pinned `anchore/sbom-action@dfcb83b97731532d72be422cbc51ee64adb6fd56` and `syft-version: v1.54.0` already used in `ci.yml`.
- Adding a second uppercase `.github/PULL_REQUEST_TEMPLATE.md` alongside the existing `.github/pull_request_template.md` would cause case-insensitive filename collisions on macOS and Windows. Mitigation: update the existing `.github/pull_request_template.md` in place.
- The `attach` job only runs on release events and `workflow_dispatch`, so its full release-upload path is not executed on a pull request. Mitigation: inspect the action inputs directly against `anchore/sbom-action`'s `action.yml` at the pinned SHA and verify on the next draft release run.

## Selected mode

- **Mode:** Standard
- Basis: targeted hardening across three workflow files and the PR template under `/.github/` (a trust surface), reversible by revert, with no runtime code or secret changes.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

All four `.github/` files are updated, all workflows parse as valid YAML with bounded timeouts, the change record passes `--strict-custody` and repo checks, CI passes on the draft PR, and the owner records sign-off before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
