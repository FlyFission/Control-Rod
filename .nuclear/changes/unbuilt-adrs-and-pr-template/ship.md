# Ship: four unbuilt decisions, pull request template

**Change slug:** `unbuilt-adrs-and-pr-template`
**Owner:** Ben Huffer
**Date:** 2026-12-08

---

## Release identity

- **Branch:** `docs/unbuilt-adrs-and-pr-template`
- **Intended release window:** after the owner's recorded yes.

## Scope and exclusions

- **Included:** the template line, four ADR Status lines, this record.
- **Excluded:** any Decision text, any other ADR, any code.

## Evidence status summary

| Area | Status | Link |
|---|---|---|
| Named technologies absent from code | pass | E-001 |
| Trust surfaces | `.github/` and `docs/adr/` | E-002 |
| Owner's recorded yes | pending | E-003, Signature below |

## Residual risks and gaps

| Risk or gap | Owner | Recheck trigger |
|---|---|---|
| A technology might be used under a spelling not searched. | Ben Huffer | The owner's read. |

## Rollback / restore plan

Revert the commit.

## Monitoring and post-release checks

| Signal | Threshold / expected behavior | Owner | Where to inspect | Action if bad |
|---|---|---|---|---|
| Change-record validation in CI | Passes | Ben Huffer | GitHub Actions | Fix the record |

## Release decision

- **Decision:** hold. The owner's sign-off is pending. The pull request stays a draft until it is given.
- **Decision maker:** Ben Huffer.
- **Rationale:** documentation only and reversible, but `.github/` and `docs/adr/` are CODEOWNERS paths.

## Signature

| Field | Entry |
|---|---|
| Surface | `.github/` and `docs/adr/` |
| Decision | Pending. The owner has not been asked and has not answered. |
| Question | Not yet asked. |
| Answer | None. No yes is recorded. |
| Name | Ben Huffer (owner); no signature or initials are typed here |
| Date | Not given |
| Head when asked | Not asked |
| Later changes | Not applicable |
| Recorded by | Claude Code (authoring agent). Sign-off pending; the pull request stays a draft until the owner gives it. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- The merge decision is stated plainly.

## Source-lineage note

Structure follows nuclear-grade context engineering; public source map at https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. No compliance claim is made.
