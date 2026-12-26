# Plan: Ignore TypeScript 7 and Mermaid 13 in Dependabot until the toolchain and the offline-assets rule catch up

1. Add the two `ignore` entries under npm, each with a drop-when comment.
2. Check the file parses.
3. Merge on green CI and the owner's recorded yes.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Dependabot's next weekly npm run proposes neither a TypeScript 7 bump nor a Mermaid 13 bump.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
