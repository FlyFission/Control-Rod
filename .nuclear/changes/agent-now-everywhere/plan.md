# Plan: Every place that names the chosen agent tells the same truth

1. spec: UsageLimitsView.used_up (UsedUpAgent: agent, until), additive; regenerate. The Run record is unchanged: adding a field to Run would make older daemons refuse jobs, so the swap stays on the run's event and the package view.
2. usage-limits.ts: fill used_up from exhaustedAgents, the claim's rule.
3. Web: lib/agentNow.ts (one note per chosen agent, author or checker, matching the claim: a used-up author waits, a used-up or not-ready checker is stood in for), shown in the prompt bar, ProjectModal and the two column pickers; Card icons and drawer custody say "in place of".
4. Tests: usage-limits.test.ts, agentNow.test.ts, seatSwap.test.ts.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

GET /usage/limits lists agents whose whole limit is used up now (used_up, the claim's own rule). The prompt bar, the new-project pickers and the Drafting and Agent-check column pickers say, beside a chosen agent that is used up or not ready, what happens to new work. The card's agent icons and the drawer's custody list say "in place of" the chosen agent after a swap. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
