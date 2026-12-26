# Risk: CI runs the API tests in their own job

- **Mode:** Standard
- Execution owner: Claude Code (the change, in the owner's project thread) and an agent working for the owner (this packet).
- Decision owner: Ben Huffer. Trust surface touched: `.github/workflows/ci.yml`, signed under sole-maintainer sign-off (see [ship](ship.md)).
- Scope: see [basis](basis.md).

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | A test stops running in CI after the split. | The two test commands together cover every package (basis). | A package that neither command runs. |
| R-02 | The `api` job fails for a reason the `typescript` job hid. | Every job ran green on the pull request head (E-01). | Any red `api` job on `main`. |
| R-03 | The merge happened before the owner's yes was recorded. | The merge is disclosed in [ship](ship.md); the owner's yes was then given in the chat and is recorded here. The owner could have chosen to revert. | The owner declining to approve after the fact. |
| R-04 | An extra runner per pull request costs more minutes. | Accepted; the cost is about three billed minutes per run (E-01). | The owner asking to go back to one job. |

## Selected mode

- **Mode:** Standard
- Basis: a change to a CI workflow that is a trust surface (`.github/`), with a recorded owner yes.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

Pull request #404 changed only `.github/workflows/ci.yml`, every CI job was green on its head `14caa1c8`, the owner's yes is recorded in the Signature table, and the API suite still runs on every pull request.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
