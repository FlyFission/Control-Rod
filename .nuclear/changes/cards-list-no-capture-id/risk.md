# Risk: `controlrod cards` lists a capture that is not planned yet without a C-id (#470)

- A script that parsed the old `C-<id>` out of the list would no longer find it. Mitigation: `answer` and `note` take the card's id from planning, never the capture id, and the only caller, `scripts/cr.mjs`, prints the lines and parses nothing.
- The change is display only: it reads `/captures` and `/packages` as before and sends nothing.

## Selected mode

- **Mode:** Standard
- Basis: a display string in a command-line helper, reversible by revert, but under `/scripts/`, a trust surface.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A not-yet-planned capture reads "(gets its id once planned)" in `controlrod cards`, and the id appears once planning gives it one.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
