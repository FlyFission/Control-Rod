# Plan: The checker sees what the last check found

1. `previousCheckSection` in `brief.ts`; `lastFailedCheck` in `work.ts`.
2. One rule in `packs/software/roles/software-pre-check.md`.
3. ADR 0024 amendment.
4. Watch the first cards that reach round 2.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

From round 2 on, a check's brief lists the last failed check's findings as fenced data, after asking for a fresh check of the whole work. A first check, and any prepared run, gets the brief it gets today.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
