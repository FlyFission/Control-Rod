# Risk: Ignore coder/websocket 1.8.16 until the toolchain moves to Go 1.26

- The rule hides 1.8.16 only. A later release that also needs `go 1.26` is proposed again. Mitigation: that PR fails `licenses` the same way and is visible.
- A `dependabot.yml` mistake could stop updates for the whole entry. Mitigation: the edit adds one keyed `ignore` list, and the file parses as YAML.

## Selected mode

- **Mode:** Standard
- Basis: one dependency version, reversible by revert, but it edits `.github/dependabot.yml`, a trust surface.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Dependabot proposes no more bumps to a version the toolchain cannot build.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
