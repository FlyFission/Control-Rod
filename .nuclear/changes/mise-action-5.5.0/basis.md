# Basis: mise-action v5.5.0 pin bump

**Change slug:** `mise-action-5.5.0`
**Related risk record:** `risk.md`
**Owner:** Ben Huffer
**Date:** 2026-12-10
**Decision this basis supports:** whether pull request #410 (Dependabot) is merged.

## Mission / need

Dependabot proposes moving the `jdx/mise-action` pin to v5.5.0 (`7e2b3c3d1450331892809a84e22e30e3f52c1e92`). On `main` the pin is v5.4.0 (`3277a0f2`) in thirteen lines and v5.3.0 (`924e7c58`) in two (`desktop-installers.yml` and `pages.yml`), so after this change every workflow uses one version. Upstream v5.5.0 adds an optional `min_version` input that no workflow here uses; v5.4.0 (already on most lines) moves mise's data directory to the workspace drive on GitHub-hosted Windows runners and makes the action always run the verified `mise` binary. The branch also carries three README screenshots (board, control-room, office) committed by the readme-shots workflow; the control-room one now shows the seat strip from #362.

## Scope

In scope: the fifteen `mise-action` pin lines across `.github/workflows/ci.yml`, `desktop-installers.yml`, `pages.yml`, `platforms.yml` and `readme-shots.yml`, the three screenshots in `docs/assets/readme/app/`, and this packet. Out of scope: any other workflow change.

## Fixed inputs

The action stays pinned by full commit SHA, with the version in a comment, as every other action in the workflows is.

## Assumptions and invalidation triggers

| Assumption | Basis | Invalidation trigger |
|---|---|---|
| `7e2b3c3d` is the upstream v5.5.0 release commit. | `gh api repos/jdx/mise-action/git/ref/tags/v5.5.0` resolved to `7e2b3c3d1450331892809a84e22e30e3f52c1e92` on 2026-12-10. | The tag moving or resolving to a different commit. |
| No workflow here depends on a Windows mise path that 5.4.0 moved. | No workflow mentions `LOCALAPPDATA`, `MISE_DATA_DIR` or `mise_dir` (searched on `main`, 2026-12-10), and most lines already run 5.4.0. | A Windows job failing on a mise path. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

The `jdx/mise-action` pin is v5.5.0 in `ci.yml`, `desktop-installers.yml`, `pages.yml`, `platforms.yml` and `readme-shots.yml`, CI is green on the pull request's head, the owner's yes is recorded in the Signature table, and nothing else in `.github/` changes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
