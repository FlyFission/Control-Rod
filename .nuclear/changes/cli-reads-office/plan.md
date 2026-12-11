# Plan: The command line reads where a card's check stands

1. Open `GET /office` to the command-line token.
2. `controlrod cards` reads it when a card is in checking and words the card as the board does; an app without the route leaves it "Being checked".
3. Tests: the token reads `/office`; the list shows ready to accept, needs you and being checked.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 is met: `controlrod cards` shows a card whose pre-check passed as "Ready to accept" and a disputed one as "Needs you", as the board does; the command-line token opens one more read route and nothing that changes state.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
