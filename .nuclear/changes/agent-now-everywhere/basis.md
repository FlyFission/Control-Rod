# Basis: Every place that names the chosen agent tells the same truth

Dec 11 2026, end-to-end QA on macOS after PR #430: all three test cards were checked by Grok because Codex's usage was used up. The drawer said so, but the prompt bar and project pickers still said "checked by Codex", and the card's checker icon only said "Checker agent grok". Follows change record silent-agent-swaps.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

GET /usage/limits lists agents whose whole limit is used up now (used_up, the claim's own rule). The prompt bar, the new-project pickers and the Drafting and Agent-check column pickers say, beside a chosen agent that is used up or not ready, what happens to new work. The card's agent icons and the drawer's custody list say "in place of" the chosen agent after a swap. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
