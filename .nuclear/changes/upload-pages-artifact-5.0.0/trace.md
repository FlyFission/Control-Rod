# Trace: upload-pages-artifact v5.0.0 pin bump

| ID | Requirement | Tests | Disposition |
|---|---|---|---|
| T-01 | Every CI job passes with the new pin. | CI on the PR head | checked in CI (E-01) |
| T-02 | Only the `actions/upload-pages-artifact` pin line changes in `.github/`. | `evidence/workflow-diff.patch` | checked (E-02) |
| T-03 | The Pages publish works with the new pin. | `pages` run on `main` after the merge | open until that run finishes (E-03) |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

The `actions/upload-pages-artifact` pin is v5.0.0 in `pages.yml`, CI is green on the pull request's head, the owner's yes is recorded in the Signature table, and nothing else in `.github/` changes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
