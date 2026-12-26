# Risk: upload-pages-artifact v5.0.0 pin bump

- **Mode:** Standard
- Execution owner: Dependabot (the bump); this packet by an agent (omp) for the owner.
- Decision owner: Ben Huffer. Trust surface touched: `.github/workflows/`, signed under sole-maintainer sign-off (see [ship](ship.md)).
- Scope: see [basis](basis.md).

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | The new version breaks the Pages publish. | Only the public website's publishing is affected. The merge itself starts a `pages` run on `main` (the workflow file changed), which is the first real test (E-03). | A red `pages` run on `main`. |
| R-02 | The pin points at a commit other than the upstream release. | Pinned by full SHA; the upstream tag resolves to it (basis). | A SHA that does not match the upstream release. |
| R-03 | Something else in `.github/` changes with the bump. | The workflow diff against `main` is retained and holds one pin line (E-02). | Any other line in the diff. |
| R-04 | An artifact from the new upload step cannot be read by the deploy step. | #407 (deploy-pages v5.0.1) merges first, so the two steps match. This is an inference; compatibility of deploy-pages v4 with the new artifact was not checked. | A failed `deploy` job in the `pages` run on `main`. |

## Selected mode

- **Mode:** Standard
- Basis: a pinned third-party action version in a workflow that is a trust surface.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

The `actions/upload-pages-artifact` pin is v5.0.0 in `pages.yml`, CI is green on the pull request's head, the owner's yes is recorded in the Signature table, and nothing else in `.github/` changes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
