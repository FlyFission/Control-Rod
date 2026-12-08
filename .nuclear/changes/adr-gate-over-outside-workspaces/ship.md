# Ship: ADR 0026, gate and record layer over outside workspaces

**Change slug:** `adr-gate-over-outside-workspaces`
**Owner:** Ben Huffer
**Date:** 2026-12-07

---

## Release identity

- **Branch:** `issues/128`
- **Intended release window:** after the owner reads ADR 0026.

## Scope and exclusions

- **Included:** ADR 0026 (Proposed), one paragraph each in `README.md` and `docs/boundary.md`, this record.
- **Excluded:** any code, any existing ADR, the follow-on issues #129 to #133, and the GitHub edits to #124 and #126.

## Evidence status summary

| Area | Status | Link |
|---|---|---|
| Public claims, originality, agents map | pass | E-001 |
| Register | same two problems as main, none added | E-001 |
| Trust surfaces | one new file under `docs/adr/` | E-002 |
| Owner read | pending | E-004 |
| Owner's recorded yes for `docs/adr/` | pending | E-003, Signature below |

## Residual risks and gaps

| Risk or gap | Owner | Recheck trigger |
|---|---|---|
| The ADR is a recommendation. Option C is recorded, not decided. | Ben Huffer | The owner's read, and #129. |
| Outside work cannot yet be brought in for a signature. | Ben Huffer | #132. |

## Rollback / restore plan

Revert the commit.

## Monitoring and post-release checks

| Signal | Threshold / expected behavior | Owner | Where to inspect | Action if bad |
|---|---|---|---|---|
| Change-record validation in CI | Passes | Ben Huffer | GitHub Actions | Fix the record |

## Release decision

- **Decision:** hold until the owner's recorded yes is in the Signature table.
- **Decision maker:** Ben Huffer.
- **Rationale:** documentation only and reversible, but `docs/adr/` is a CODEOWNERS path.

## Signature

| Field | Entry |
|---|---|
| Surface | `docs/adr/` |
| Decision | Approve the pull request that adds ADR 0026 under `docs/adr/` and mark it Accepted |
| Question | "Accept ADR 0026 (Control Rod is the gate and record layer over outside workspaces, option A) so the pull request can merge?" |
| Answer | pending |
| Name | pending |
| Date | pending |
| Recorded by | pending |

The maintainer will be asked: "Accept ADR 0026 (option A: Control Rod is the gate and record layer over outside workspaces, with option C left open for client and restricted-data lanes) so the pull request can merge?"

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- The merge decision is stated plainly.

## Source-lineage note

Structure follows nuclear-grade context engineering; public source map at https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. No compliance claim is made.
