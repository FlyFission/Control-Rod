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

- **Decision:** approved for merge once CI is green, on the sole maintainer's recorded yes (see Signature).
- **Decision maker:** Ben Huffer.
- **Rationale:** documentation only and reversible, but `.github/` and `docs/adr/` are CODEOWNERS paths.

## Signature

Recorded under [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

| Field | Entry |
|---|---|
| Surface | `.github/pull_request_template.md` and `docs/adr/` (ADRs 0007, 0009, 0013, 0014) |
| Decision | Approve: pull request #361 as it stood at `b7aa54ba` |
| Question | The paragraph quoted word for word below, asked by the agent (omp) in the owner's omp session on 2026-12-10, after the review of #361, #332, #331 and #316 and before 22:26 UTC (17:26 America/New_York) |
| Answer | "Yes, I approve merging #361. Mark #332 ready and merge it, fix #331's gaps, and close #316.", Ben Huffer, project owner and sole maintainer, in the same session, 2026-12-10, after the question and before 22:26 UTC; the chat does not carry a finer timestamp |
| Name | Ben Huffer (owner); no signature or initials are typed here |
| Date | 2026-12-10, before 22:26 UTC |
| Head when asked | `b7aa54ba` |
| Later changes | This record (`ship.md`) only; it touches nothing in `.github/` or `docs/adr/` |
| Recorded by | An agent (omp) working for the owner, from the owner's answer. Ben Huffer did not write this entry |

The question, word for word:

> #361 (head `b7aa54ba`) changes two trust surfaces. In `docs/adr/` it adds "Not built: as of 2026-12-08 nothing in this repository uses it" to the Status lines of ADRs 0007, 0009, 0013 and 0014, and leaves the Decision text unchanged. In `.github/pull_request_template.md` it changes the Change record line to `.nuclear/changes/<slug>/`, or "none: not an approval or trust change (AGENTS.md rule 1)". Do you approve merging #361?

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- The merge decision is stated plainly.

## Source-lineage note

Structure follows nuclear-grade context engineering; public source map at https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. No compliance claim is made.
