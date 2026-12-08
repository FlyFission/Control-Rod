# Trace: ADR 0026, gate and record layer over outside workspaces

**Change slug:** `adr-gate-over-outside-workspaces`
**Owner:** Ben Huffer
**Date:** 2026-12-07

---

| ID | Claim | Basis link | Control / design feature | Evidence | Ship posture | Status |
|---|---|---|---|---|---|---|
| C-001 | Every statement about what exists today cites code or a merged document. | `risk.md` Success criterion | Citations in the ADR | E-004, E-005 | Merge | pending owner read; an independent agent review checked the citations (E-005) |
| C-002 | The new text passes the public-claims check and adds no register problem. | `risk.md` Success criterion | `tools/check_public_claims.py`, `tools/check_register.py` | E-001 | Merge | pass |
| C-003 | The only trust-surface path touched is one new file under `docs/adr/`. | `plan.md` Not touched | Diff scope | E-002 | Merge | pass |
| C-004 | The ADR is accepted only by the owner's recorded yes. | `risk.md` Trust surface | `ship.md` Signature table | E-003 | Hold until recorded | pass: owner's yes recorded in `ship.md` Signature, 2026-12-08 |
| N-001 | **Not claimed:** that any follow-on work is built, that option C is decided, or any assurance, certification or compliance. | `risk.md` | none | none | n/a | n/a |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- Every claim has a status.

## Source-lineage note

Structure follows nuclear-grade context engineering; public source map at https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. No compliance claim is made.
