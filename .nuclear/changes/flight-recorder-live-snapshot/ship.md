# Ship: coherent flight-recorder verification

Release decision: **the owner signed off the change on 2026-12-25** (see Signature); merge on green CI.

- Proposed: coherent verification of the live recorder.
- Independent read-only review found no blocker in the cooperative-lock scope; native macOS and Windows execution and exact-head CI remain outstanding until the CI run on the signature head reports.
- Rollback: revert the change; log format is unchanged.
- Monitoring: watch recorder lock failures, false truncation reports, stale-recorder refusals and purge verification failures. Old/non-cooperating writers and adversarial filesystem replacement are outside lock guarantees.

## Signature

| Field | Entry |
|---|---|
| Decision | Merge PR 570 to main once CI is green: the audit-integrity code in `daemon/internal/governance/` (treated as trust-sensitive under the prior audit record) |
| Question | Form in the owner's omp session on 2026-12-25: "Drafts whose only blocker is your recorded yes — sign off which?" The option for this pull request read: "#570 Flight recorder verification during live appends (audit-integrity, daemon/internal/governance/)". The form's introduction said this draft's only blocker was the owner's recorded yes |
| Answer | Ben Huffer checked #570 among the three he signed off |
| Given | 2026-12-25, in the owner's omp session, as the form's answer. Recorded by the agent |
| Head when asked | `b9d66027fce5f86725fad5e098e66923cd602722` |
| Recorded by | An agent (omp) working for the owner, from the owner's answer. The agent does not type a signature, a name or initials for the owner |


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Concurrent verification sees a complete chain while appends are active; stable malformed/truncated/altered logs remain rejected; stale writers fail without writing. Native platform qualification and independent review are outstanding until evidenced.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
