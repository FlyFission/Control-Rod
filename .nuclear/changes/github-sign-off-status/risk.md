# Risk: GitHub sign-off status

- **Mode:** Standard
- Execution owner: authoring agent.
- Decision owner: Ben Huffer. No trust surface is edited.
- Scope: the status post, its tests, the getting-started section, and this record.

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | A policy acceptance or a later commit is reported as success. | Success requires a passkey decision with no signing-policy field, on the current head. A later head posts pending. | A success post whose reason is not a passkey accept. |
| R-02 | The token reaches an agent or a log. | The token is a private file, not an environment variable. The status body does not contain it. A name containing `TOKEN` is already stripped from agent extra env. | The token appearing in a status body, a URL, or an agent environment. |
| R-03 | This change edits `.github/` without a yes that names that path. | The diff does not touch `.github/`. | Any edit under `.github/`. |

## Selected mode

- **Mode:** Standard
- Basis: the status is an acceptance signal a repository may require. The token is a credential. No trust-surface file is edited.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

1. The tests cover pending, success, failure, and a later commit.
2. `.github/` is unchanged.

## Source-lineage note

Local engineering evidence under the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
