# Trace: four unbuilt decisions, pull request template

**Change slug:** `unbuilt-adrs-and-pr-template`
**Owner:** Ben Huffer
**Date:** 2026-12-08

---

| ID | Claim | Basis link | Control / design feature | Evidence | Ship posture | Status |
|---|---|---|---|---|---|---|
| C-001 | None of the named technologies appears in the code or package files. | `risk.md` Success criterion | git grep | E-001 | Merge | pass |
| C-002 | Only the template line and four Status lines change. | `plan.md` Not touched | Diff scope | E-002 | Merge | pass |
| C-003 | The change merges only with the owner's recorded yes. | `risk.md` Trust surface | `ship.md` Signature | E-003 | Hold until recorded | pending: the yes has not been given |
| N-001 | **Not claimed:** that any decision is reversed, that the owner has agreed, or any assurance, certification or compliance. | `risk.md` | none | none | n/a | n/a |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- Every claim has a status.

## Source-lineage note

Structure follows nuclear-grade context engineering; public source map at https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. No compliance claim is made.
