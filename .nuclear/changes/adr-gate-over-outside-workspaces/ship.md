# Ship: ADR 0026, gate and record layer over outside workspaces

**Change slug:** `adr-gate-over-outside-workspaces`
**Owner:** Ben Huffer
**Date:** 2026-12-07

---

## Release identity

- **Branch:** `issues/128`
- **Intended release window:** after the owner reads ADR 0026.

## Scope and exclusions

- **Included:** ADR 0026 (Proposed), one paragraph in `docs/boundary.md`, this record. `README.md` is unchanged.
- **Excluded:** any code, any existing ADR, the follow-on issues #129 to #133, and the GitHub edits to #124 and #126.

## Evidence status summary

| Area | Status | Link |
|---|---|---|
| Public claims, originality, agents map | pass | E-001 |
| Register | same two problems as main, none added | E-001 |
| Trust surfaces | one new file under `docs/adr/` | E-002 |
| Owner read | pending | E-004 |
| Owner's recorded yes for `docs/adr/` | pass | E-003, Signature below |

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

- **Decision:** ship. The owner's yes is recorded in the Signature table (2026-12-08). Accepting ADR 0026 as written includes its recommendation that outside work follows the project's check-in settings (reading 2).
- **Decision maker:** Ben Huffer.
- **Rationale:** documentation only and reversible, but `docs/adr/` is a CODEOWNERS path.

## Signature

| Field | Entry |
|---|---|
| Surface | `docs/adr/` |
| Decision | Accept ADR 0026 (option A) and approve the pull request that adds it |
| Question | "Do you accept ADR 0026 (option A) and approve pull request #322 for the trust surface docs/adr/?" |
| Answer | Yes. "Accept 322 and 0026" |
| Name | Ben Huffer |
| Date | 2026-12-08 |
| Head when asked | `d0b015a6` |
| Later changes | This commit only: the Signature table and the follow-up edits listed under "Changes to make after a yes" |
| Recorded by | Claude Code (Opus 5.5), from the owner's message in his own session |

The maintainer will be asked one question, answerable yes or no: "Do you accept ADR 0026 (option A) and approve pull request #322 for the trust surface docs/adr/?"

## Changes to make after a yes

Done in a follow-up commit, after the Signature table is filled in by the recording, never by the implementer:
1. `docs/adr/0026-gate-over-outside-workspaces.md`: Status line to Accepted with the date of the yes.
2. `docs/boundary.md`: change "(proposed in ADR 0026)" to a plain link to ADR 0026.
3. `README.md`: add this paragraph at the end of "Why builders use Control Rod", before the `---`: "**Where it sits (ADR 0026 (link to `docs/adr/0026-gate-over-outside-workspaces.md`)).** You can keep launching and watching agents in the workspace you like. Control Rod is the place that work is checked by a different vendor's agent, accepted the way your project's settings require, and recorded. Today `controlrod check` checks a branch from any workspace; bringing outside work in for acceptance is planned (#132)." Reword it if #132 or the owner's answer on which sign-off outside work needs says otherwise.
4. `trace.md` C-004 and `verification.md` E-003: set to pass, quoting the Signature table.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- The merge decision is stated plainly.

## Source-lineage note

Structure follows nuclear-grade context engineering; public source map at https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. No compliance claim is made.
