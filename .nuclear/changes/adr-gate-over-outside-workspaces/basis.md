# Basis: ADR 0026, gate and record layer over outside workspaces

**Related risk record:** `risk.md`
**Change slug:** `adr-gate-over-outside-workspaces`
**Owner:** Ben Huffer
**Date:** 2026-12-07
**Decision this basis supports:** whether the owner accepts ADR 0026 (option A) and approves its pull request for the trust surface `docs/adr/`. The ADR merges as Proposed; the changes listed in `ship.md` under "Changes to make after a yes" follow the yes.

---

## Mission / need

Issue #128 asks for an ADR that states Control Rod's place next to the parallel-agent workspaces: the gate and the record, over whichever workspace people use. The owner has not yet chosen between options A, B and C. The ADR recommends A, records C as a possible later addition and leaves the choice to the owner.

## Fixed inputs

- Issue #128 and its follow-on issues #129 to #133.
- `docs/superpowers/specs/2026-11-08-program-gap-analysis.md`, sections 2 and 7.
- ADR 0019, 0023, 0024 and 0025; `docs/patterns/workbench-donors.md`.
- What exists at HEAD `f0e238ba`: `controlrod check`, the check action, the `control-rod/sign-off` status.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- A reviewer can see what the ADR recommends, what it leaves to the owner and what it does not change.

## Source-lineage note

Structure follows nuclear-grade context engineering; public source map at https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. No compliance claim is made.
