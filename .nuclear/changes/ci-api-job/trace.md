# Trace: CI runs the API tests in their own job

| ID | Requirement | Tests | Disposition |
|---|---|---|---|
| T-01 | Every CI job passes with the `api` job added. | CI on the #404 head | checked in CI (E-01) |
| T-02 | Only `.github/workflows/ci.yml` changes, and the two test commands cover every package. | `evidence/workflow-diff.patch` | checked (E-02) |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

Pull request #404 changed only `.github/workflows/ci.yml`, every CI job was green on its head `14caa1c8`, the owner's yes is recorded in the Signature table, and the API suite still runs on every pull request.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
