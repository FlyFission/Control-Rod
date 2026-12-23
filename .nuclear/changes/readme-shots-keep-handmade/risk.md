# Risk: readme-shots-commit keeps pictures it did not make

- A picture the spec stops making, or renames, stays in the folder as an orphan until someone deletes it. Mitigation: the header says so, and a README link to it still works.
- Without the `rm`, plain `cp` would write through a symlink the branch committed under a picture's name (reproduced locally). Mitigation: `cp --remove-destination`, and a refusal when the picture folder is not a plain folder of the checkout.
- The job keeps its write token. Mitigation: nothing about the token, the trigger, the `if` guard or the artifact checks changes; the commit step still refuses anything outside `docs/assets/readme/app/*.png`.

## Selected mode

- **Mode:** Standard
- Basis: a one-line removal in a workflow that holds a write token; reversible by revert, but it edits `.github/workflows/`, a trust surface.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The bot adds and replaces pictures and never deletes one, so a hand-made picture survives any run.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
