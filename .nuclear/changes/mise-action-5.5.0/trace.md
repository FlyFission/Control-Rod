# Trace: mise-action v5.5.0 pin bump

| ID | Requirement | Tests | Disposition |
|---|---|---|---|
| T-01 | Every CI job passes with the v5.5.0 pin. | CI on the PR head | checked on `ad79bee3` (E-01) and `0f641fd7` (E-04); the merged head `f4386f24` had no pre-merge CI and differs from `0f641fd7` only in two screenshots (E-05); `main` was green after the merge (E-06) |
| T-02 | Only the `mise-action` pin lines change in `.github/`. | `evidence/workflow-diff.patch` | checked (E-02) |
| T-03 | The Pages publish works with the new pin. | `pages` run on `main` after the merge | checked (E-03, E-04) |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

The `jdx/mise-action` pin is v5.5.0 in `ci.yml`, `desktop-installers.yml`, `pages.yml`, `platforms.yml` and `readme-shots.yml`, CI is green on the pull request's head, the owner's yes is recorded in the Signature table, and nothing else in `.github/` changes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
