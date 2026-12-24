# Plan: close the audit review's sign-in and release follow-ups

1. `cliUser` returns the terminal owner only (AF-01).
2. `sessionUser` honours an unnamed session only while passkeys are off (AF-02).
3. The release workflow's resolve job refuses a commit not on the default branch (AF-03).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

AF-01 to AF-03 are implemented and tested, and the API tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
