# Risk: The command line reads where a card's check stands

- **Mode:** Standard
- Execution owner: Claude Code, QA thread of 2026-12-11.
- Decision owner: Ben Huffer. `services/api/src/auth.ts` is a trust surface.

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | The token reads more than it should. | One read-only route, scoped to the owner's organization like `GET /packages`; the token's existing test still checks it opens no write route. | Any state change made with the command-line token alone through this route. |

## Selected mode

- **Mode:** Standard
- Basis: reversible by revert; read-only.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 is met: `controlrod cards` shows a card whose pre-check passed as "Ready to accept" and a disputed one as "Needs you", as the board does; the command-line token opens one more read route and nothing that changes state.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
