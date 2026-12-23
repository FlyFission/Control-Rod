# Risk: Bump jdx/mise-action from 5.5.0 to 5.6.1

- An action release could change how tools are installed. Mitigation: the `mise` version stays pinned, and every job that uses the action runs in CI on this PR.
- A wrong SHA would pin unreviewed code. Mitigation: the SHA was checked against the `v5.6.1` tag through the GitHub API.

## Selected mode

- **Mode:** Standard
- Basis: one pinned action moved one minor release, reversible by revert, but it edits `.github/workflows/`, a trust surface.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that installs tools runs the 5.6.1 release of the action, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
