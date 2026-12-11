# Basis: close the audit review's sign-in and release follow-ups

**Change slug:** `audit-followups`
**Related risk record:** `risk.md`
**Owner:** Ben Huffer
**Date:** 2026-12-11
**Decision this basis supports:** whether `auth.ts` and the release workflow change to close the independent review's follow-ups.

## Mission / need

The independent Codex review of the 2026-12-11 security audit (project thread "Audit Control Rod's security") named these gaps.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Change the two protected files | "Yes, change both" | 2026-12-11, 17:39:31 UTC, project thread "Audit Control Rod's security": the option he chose on the card "Let me change two protected files to close the last review items?", which read: I edit services/api/src/auth.ts (the terminal token acts only as the owner; no passkey-less sessions with passkeys on) and the release workflow (only commits on main get built). Then I merge on green. | Build both, add them to the open pull request, merge on green. | Anything beyond these two files. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

AF-01 to AF-03 are implemented and tested, and the API tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
