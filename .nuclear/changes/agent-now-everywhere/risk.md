# Risk: Every place that names the chosen agent tells the same truth

- **Selection unchanged.** No claim or checker-selection code changes; the screens read the same rule the claim uses.
- **Stale reads.** Usage refreshes each minute and runtimes every 5 s; a note can lag a reset by up to a minute.
- **Trust surface:** spec/ (additive UsageLimitsView.used_up). Owner's yes recorded in ship.md before merge.

## Selected mode

- **Mode:** Standard
- Basis: additive field and display only; revert removes the notes.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

GET /usage/limits lists agents whose whole limit is used up now (used_up, the claim's own rule). The prompt bar, the new-project pickers and the Drafting and Agent-check column pickers say, beside a chosen agent that is used up or not ready, what happens to new work. The card's agent icons and the drawer's custody list say "in place of" the chosen agent after a swap. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
