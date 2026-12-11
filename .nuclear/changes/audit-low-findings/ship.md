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
| Decision | Pending: merge to main |
| Question | deferred: filled when the owner answers the merge card |
| Answer | deferred: filled when the owner answers the merge card |
| Head when asked | deferred: filled when the owner answers the merge card |
| Later changes | deferred: filled when the owner answers the merge card |
| Recorded by | Claude, from the owner's own choice on a card. No signature or initials are typed for him |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

LF-01 to LF-09 are implemented and tested, and the API, daemon, desktop and check Action tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
