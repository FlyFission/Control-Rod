# Trace: The command line reads where a card's check stands

| Requirement | Change | Tests and checks | Disposition |
|---|---|---|---|
| FR-01 `controlrod cards` words a card in checking as the board does. | `cards.mjs`, `auth.ts` | `scripts/test/cards.test.mjs`, `services/api/test/cli-token.test.ts` | implemented |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 is met: `controlrod cards` shows a card whose pre-check passed as "Ready to accept" and a disputed one as "Needs you", as the board does; the command-line token opens one more read route and nothing that changes state.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
