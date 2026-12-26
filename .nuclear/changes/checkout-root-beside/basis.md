# Basis: Cards start when a denied folder sits beside the checkout

On 2026-12-05 a ten-card autonomy run on the owner's Mac (main 66057ad, Sonnet authors, Light signing) scored 0 of 10. Every author run failed about 0.2 s after starting, before any agent process ran, with: "checkout refused: checkout overlaps a protected location (<repos folder>/universal-skills/skills/repo-siphon)". Nothing retried and no card moved for 22 minutes.

Cause: `~/.claude/skills/repo-siphon` is a link into a skills repo that lives in the same repos folder as the project. `DeniedChecked` correctly denies a login store's link targets at their real paths. `validateCheckoutHost` then compared every denied path with the workspace root in both directions, so a root that merely held the denied folder beside the checkout was refused. The home folder already had this exception (it holds ~/.ssh and every checkout); the root did not.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A card whose workspace root holds a denied path beside its checkout (for example a skill folder linked from ~/.claude that lives in the same repos folder) starts its author run. The root still may not sit inside a protected path; the checkout and its Git folders still may not overlap one in either direction; the daemon home and login folders still may not overlap the root in either direction. Runner tests and Go vet (linux, darwin) pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
