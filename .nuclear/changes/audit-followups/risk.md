# Risk: close the audit review's sign-in and release follow-ups

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | When the owner was suspended, the command-line token acted as the next active member. | The token acts only as the owner who set Control Rod up, only while active (`cliUser` is `terminalOwner`). | A token request answered as another member. |
| R-02 | A session started with no passkey (passkeys off) counted again once passkeys were on and the person enrolled one. | With passkeys on, only a session that names a passkey counts. | An unnamed session honoured with passkeys on. |
| R-03 | The release workflow built any tag or draft target while holding the signing secrets. | The resolve job refuses a commit that is not on the default branch. | A release build of a commit outside main. |
| R-04 | Sessions from before sessions named their passkey stop counting with passkeys on, so such a browser signs in again once. | Accepted: passkeys have been off by default since 2026-12-02, and every session started with passkeys on names its passkey. | A report of repeated sign-outs. |

## Selected mode

- **Mode:** Standard
- Basis: touches `services/api/src/auth.ts` and `.github/workflows/desktop-installers.yml` (trust surfaces); reversible by revert; no spec or wire change.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

AF-01 to AF-03 are implemented and tested, and the API tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
