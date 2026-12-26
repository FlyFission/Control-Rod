# Ship: Save the team address once

## Signature

| Field | Entry |
|---|---|
| Decision | Merge this pull request to main (it changes `scripts/`, a trust surface) |
| Question | "Merge PR 455 (save the team address; changes the launcher in scripts/)?" (decision card in the owner's project thread "Add team sign-in and roles", 2026-12-11) |
| Answer | Ben Huffer chose "Yes, merge PR 455" |
| Given | 2026-12-11T14:43:03Z (UTC) |
| Head when asked | `0a6fd5a` |
| Later changes | this Signature table only |
| Limit | Covers the pull request as it stands when asked |
| Recorded by | The agent, from the owner's answer. No signature or initials are typed for the owner |

Release decision: merge on the owner's yes above, with CI green; ships with the next `controlrod update`.

Rollback: `controlrod team --off`, or revert the merge. Nothing is migrated.

Monitoring after merge: a launch with a saved address whose writes are refused, or a desktop app that opens localhost while an address is saved.

## Required links

[Risk](risk.md), [proof](proof.md).

## Exit criteria

The owner's yes is recorded above, CI is green, and this record validates.

## Source-lineage note

Local engineering evidence using the repository workflow. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
