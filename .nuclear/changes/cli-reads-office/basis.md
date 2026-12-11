# Basis: The command line reads where a card's check stands

Issue #444, from the end-to-end QA run of 2026-12-11. A practice card's pre-check passed and the board showed "Ready to accept", but `controlrod cards` printed "Being checked": the command line maps package status only, and the board reads the pre-check from the office items (`apps/web/src/lib/board.ts`, `preCheckState`), which the command-line token could not open.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Work through the QA bug list and merge the fixes when green. | "Keep pushing these and expediting these. You have my merge permission on all of them." | 2026-12-11T16:04:50Z | Covers this fix to #444, merged on green. | Any route that changes state. |

## Scope

`services/api/src/auth.ts` (`GET /office` added to `CLI_ROUTES`), `scripts/lib/cards.mjs`, their tests, this record.

## Assumptions and invalidation triggers

- The token already reads every card and project; the office items add which pre-checks passed or disagreed for the same cards. If the office later carries anything more sensitive, this route is reconsidered.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 is met: `controlrod cards` shows a card whose pre-check passed as "Ready to accept" and a disputed one as "Needs you", as the board does; the command-line token opens one more read route and nothing that changes state.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
