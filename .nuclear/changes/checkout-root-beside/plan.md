# Plan: Cards start when a denied folder sits beside the checkout

1. Reproduce as a test: a login store with a link whose target sits in the repos folder beside the checkout.
2. Split the overlap rule: daemon home and login folders keep the both-ways rule against the root; other denied paths only refuse a root inside them. The checkout and its Git folders (now including GitDir and CommonDir) refuse overlap both ways.
3. Keep every existing refusal test; add class tests (denied beside, denied in checkout, denied holds checkout, denied in the Git folders).
4. Rerun the ten-card scoreboard on the Mac after merge and `controlrod update`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A card whose workspace root holds a denied path beside its checkout (for example a skill folder linked from ~/.claude that lives in the same repos folder) starts its author run. The root still may not sit inside a protected path; the checkout and its Git folders still may not overlap one in either direction; the daemon home and login folders still may not overlap the root in either direction. Runner tests and Go vet (linux, darwin) pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
