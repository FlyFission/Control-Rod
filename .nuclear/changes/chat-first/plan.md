# Plan: Chat first

First verify the baseline and define denials. Add scoped storage, test an incremental response and isolated cancellation, then validate both client paths and restore. Keep trust edits separate.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An authorized user can switch views, read partial text and cancel. Sign-in regressions, cross-actor reads and unrequested jobs block release.

## Source-lineage note

Local engineering evidence under the repository workflow. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
