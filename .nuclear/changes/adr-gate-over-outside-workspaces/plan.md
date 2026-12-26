# Plan: ADR 0026, gate and record layer over outside workspaces

**Change slug:** `adr-gate-over-outside-workspaces`
**Owner:** Ben Huffer
**Date:** 2026-12-07
**Branch:** `issues/128`

---

1. Read ADR 0019, 0023, 0024 and the gap analysis. Check each statement about today against code or a merged document.
2. Write ADR 0026 as Proposed.
3. Add one paragraph to `docs/boundary.md`, worded as proposed. `README.md` is not changed until the owner says yes (see `ship.md`).
4. Run the checks in `verification.md` and validate this record.

## Affected files

`docs/adr/0026-gate-over-outside-workspaces.md` (new), `docs/boundary.md`, this record. `docs/adr/` is a CODEOWNERS path and needs the owner's recorded yes.

## Not touched

`policies/`, `tests/redteam/`, `.github/`, `spec/`, `kernel/`, any existing ADR, any code.

## Rollback

Revert the commit.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- A reviewer can repeat every check in `verification.md`.

## Source-lineage note

Structure follows nuclear-grade context engineering; public source map at https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. No compliance claim is made.
