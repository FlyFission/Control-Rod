# Ship: package setup and the press floor

Release decision: **pull request for owner review; no merge or release is authorized by this record.**

- **Proposed:** merge to main.
- **Known:** a round after an agent changed a dependency starts without installing it (R-03).
- **Not claimed:** no macOS run; uv and bun setup paths covered by unit tests only.

Rollback: revert the commit. Setup and the press rule return to their earlier behavior.

Monitoring after merge: cards whose author runs keep starting without packages.

## Signature

| Field | Entry |
|---|---|
| Decision | pending: merge of this pull request |
| Question | pending |
| Answer | pending |
| Head when asked | pending |
| Later changes | pending |
| Recorded by | Claude, from the owner's own choice on a card. No signature or initials are typed for him |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

SP-01 and SP-02 are implemented and tested, the runner suite and the whole API suite pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
