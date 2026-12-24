# Risk: The checker sees what the last check found

- R-01: anchoring. A checker shown old findings may look only at those. The brief asks for a full check first and gives the findings after it. Whether agents follow that order cannot be proved from here.
- R-02: findings that steer the next checker. They are fenced as data, like the author's copy, and called another agent's claims.
- R-03: a real defect withdrawn. A withdrawal must be written down as a finding, so the person sees it on the card.
- R-04: a longer brief. The list is held to about 4,000 characters; the rest stays in the file.
- Trust surfaces: `docs/adr/`. It also changes how work is checked, so the owner's yes is needed for that by itself.

## Selected mode

- **Mode:** Standard
- Basis: bounded change under existing policy checks, reversible by revert.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

From round 2 on, a check's brief lists the last failed check's findings as fenced data, after asking for a fresh check of the whole work. A first check, and any prepared run, gets the brief it gets today.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
