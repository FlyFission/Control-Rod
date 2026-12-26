# Risk: mise-action v5.5.0 pin bump

- **Mode:** Standard
- Execution owner: Dependabot (the bump); this packet by an agent (omp) for the owner.
- Decision owner: Ben Huffer. Trust surface touched: `.github/workflows/`, signed under sole-maintainer sign-off (see [ship](ship.md)).
- Scope: see [basis](basis.md).

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | The new action version breaks a CI job. | Every CI job ran on the PR head with the new pin (E-01). | Any red job. |
| R-02 | The pin points at a commit other than the upstream release. | Pinned by full SHA; the upstream `v5.5.0` tag resolves to it (basis). | A SHA that does not match the upstream release. |
| R-03 | Something else in `.github/` changes with the bump. | The workflow diff against `main` is retained and holds only `mise-action` pin lines (E-02). | Any other line in the diff. |
| R-04 | The `pages`, `platforms`, `desktop-installers` and `readme-shots` workflows are not run by `ci`, so the new pin is not exercised there before merge. | The `pages` run that the merge starts on `main` is read (E-03); the others run on their own triggers and a failure there means revert. | A red run of any of them on `main`. |

## Selected mode

- **Mode:** Standard
- Basis: a pinned third-party action version in a workflow that is a trust surface.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

The `jdx/mise-action` pin is v5.5.0 in `ci.yml`, `desktop-installers.yml`, `pages.yml`, `platforms.yml` and `readme-shots.yml`, CI is green on the pull request's head, the owner's yes is recorded in the Signature table, and nothing else in `.github/` changes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
