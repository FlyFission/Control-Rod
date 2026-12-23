# Plan: Ignore coder/websocket 1.8.16 until the toolchain moves to Go 1.26

1. Add the `ignore` entry under gomod.
2. Check the file parses.
3. Merge on green CI and the owner's recorded yes.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Dependabot proposes no more bumps to a version the toolchain cannot build.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
