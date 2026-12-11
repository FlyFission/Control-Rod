# Trace: Every place that names the chosen agent tells the same truth

| Need | Code | Test |
| --- | --- | --- |
| The server says who is used up, by the claim's rule | services/api/src/usage-limits.ts usageLimitsView, spec UsedUpAgent | usage-limits.test.ts "lists agents whose whole limit is used up now" |
| Prompt bar, pickers and columns say what happens now | apps/web/src/lib/agentNow.ts, PromptBar.tsx, ProjectModal.tsx, BoardView.tsx | agentNow.test.ts |
| Card icons and drawer say "in place of" | cardFacts.ts standIns, Card.tsx, BoardReviewDrawer.tsx | seatSwap.test.ts |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

GET /usage/limits lists agents whose whole limit is used up now (used_up, the claim's own rule). The prompt bar, the new-project pickers and the Drafting and Agent-check column pickers say, beside a chosen agent that is used up or not ready, what happens to new work. The card's agent icons and the drawer's custody list say "in place of" the chosen agent after a swap. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
