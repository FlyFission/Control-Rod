# Ship: Runs end what they started outside their process group

Release decision: **merge to main once the owner's sign-off is recorded below.**

- **Decided:** merge the pull request that carries this record.
- **Not claimed:** independent review; a run on a real Mac.

## Signature

| Field | Entry |
|---|---|
| Decision | Pending |
| Question | Pending |
| Answer | Pending |
| Given | Pending |
| Head when asked | Pending |
| Limit | Covers the pull request as it stands when asked |
| Recorded by | The agent, from the owner's answer. No signature or initials are typed for the owner |

Rollback: revert the merge. No migration.

Monitoring after merge: run processes still running after their card ends (`ps` on the Mac after a card is accepted); "[daemon] ended N process(es) the run started outside its process group" lines in run logs.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 is met: in process group mode a process the run started in its own session is ended when the run ends, and only if it is still the process that was seen; the runner suite passes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
