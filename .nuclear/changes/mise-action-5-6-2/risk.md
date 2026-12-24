# Risk: Bump jdx/mise-action from 5.6.1 to 5.6.2

- An action release could change how tools are installed. Its one listed breaking change is for workflows that leave `version` unset, which now need `mise` 2025.11.11 or later. 16 of the 17 uses pin `version: 2026.12.0`. The `web-e2e` job in `ci.yml` sets no version, as before this change, so it takes the newest release. The jobs that use the action and run on pull requests run in CI on this PR.
- A wrong SHA would pin unreviewed code. Open: the agent could not read the upstream tag, so a reviewer must check it.

## Selected mode

- **Mode:** Standard
- Basis: one pinned action moved one patch release, reversible by revert, but it edits `.github/workflows/`, a trust surface.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that installs tools runs the 5.6.2 release of the action, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
