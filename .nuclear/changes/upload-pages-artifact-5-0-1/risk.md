# Risk: Bump actions/upload-pages-artifact from 5.0.0 to 5.0.1

- A release could change how the Pages artifact is built. Mitigation: the Pages job builds on this PR where the workflow triggers, and the site is checked after merge.
- A wrong SHA would pin unreviewed code. Mitigation: the SHA was checked against the `v5.0.1` tag through the GitHub API.

## Selected mode

- **Mode:** Standard
- Basis: one pinned action moved one patch release, reversible by revert, but it edits `.github/workflows/`, a trust surface.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The Pages workflow runs the 5.0.1 release of the action, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
