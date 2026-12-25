# Risk: Bump jdx/mise-action from 5.6.1 to 5.6.2

- A release could change how mise runs. Mitigation: every job that uses mise runs in CI on this PR, on all five platforms.
- A wrong SHA would pin unreviewed code. Mitigation: the SHA was checked against the `v5.6.2` tag through the GitHub API.

## Selected mode

- **Mode:** Standard
- Basis: one pinned action moved one patch release across 6 workflow files, reversible by revert, and `.github/workflows/` is a trust surface.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that runs mise-action uses the 5.6.2 release, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
