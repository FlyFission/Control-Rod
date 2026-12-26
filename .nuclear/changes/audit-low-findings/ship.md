# Ship: close the low findings of the December security review

Release decision: **merge to main, on the owner's recorded yes below.**

- **Proposed:** merge to main.
- **Known:** a change to agent instruction files now waits for a person under every signing policy (R-08).
- **Not claimed:** Codex was not run against a planted `.codex`; no desktop build was run on macOS or Windows.

Rollback: revert the commits.

Monitoring after merge: cards that wait for a person because of instruction files, and Codex author runs refused for their settings.

## Signature

| Field | Entry |
|---|---|
| Decision | Merge #451 to main |
| Question | The coordinator's project chat update listing the pull requests in flight on 2026-12-11, PR #451 among them |
| Answer | Ben Huffer wrote "Keep pushing these and expediting these. You have my merge permission on all of them." at 2026-12-11T16:04:50Z (UTC) in the project chat |
| Head when asked | `99052836` |
| Later changes | merges of main (conflicts in the card terminal and command list), the repository shell made owner-only, bot screenshot refreshes, and this Signature table |
| Recorded by | Claude, from the owner's own words in the project chat. No signature or initials are typed for him |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

LF-01 to LF-09 are implemented and tested, and the API, daemon, desktop and check Action tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
