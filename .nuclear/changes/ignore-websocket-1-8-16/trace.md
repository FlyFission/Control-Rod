# Trace: Ignore coder/websocket 1.8.16 until the toolchain moves to Go 1.26

| Need | Code | Test |
| --- | --- | --- |
| Dependabot skips 1.8.16 | `.github/dependabot.yml` | YAML parse; next weekly Dependabot run |
| Rule is dropped with the toolchain move | comment beside the rule | review at the Go 1.26 move |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Dependabot proposes no more bumps to a version the toolchain cannot build.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
