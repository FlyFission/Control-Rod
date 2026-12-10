# Risk: Cards start when a denied folder sits beside the checkout

- Trust surface: `daemon/internal/runner/checkout.go` (CODEOWNERS). Needs the owner's recorded yes.
- Relaxed: a policy-denied path (or a login link's real target) inside the workspace root but outside the checkout and its Git folders no longer refuses the checkout. The root itself is not handed to the run; reads of the denied path stay denied by the sandbox, as for ~/.ssh inside the home folder.
- Tightened: the checkout's Git folders (GitDir, CommonDir) are now held to the same both-ways rule as the checkout.
- Unchanged: the daemon home and CLI login folders still may not overlap the root in either direction; a root inside any protected path is refused.

## Selected mode

- **Mode:** Standard
- Basis: reversible by revert, no migration, no route or data change.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A card whose workspace root holds a denied path beside its checkout (for example a skill folder linked from ~/.claude that lives in the same repos folder) starts its author run. The root still may not sit inside a protected path; the checkout and its Git folders still may not overlap one in either direction; the daemon home and login folders still may not overlap the root in either direction. Runner tests and Go vet (linux, darwin) pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
