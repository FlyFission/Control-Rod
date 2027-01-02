# Ship: time for local models to work

Release decision: **waiting for the owner's yes**.

## Signature

| Field | Entry |
|---|---|
| Surface | `daemon/internal/runner/` |
| Decision | Merge the longer limits for local models, whole file edits, and the `.agents` exception for OpenCode |
| Question | not asked yet |
| Answer | pending |

## Known limits

- More time does not make a model start writing.
- Rollback: revert. No stored data changes shape.
- Monitoring after merge: local cards end with a patch or a stated reason.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). What this follows: [local-model-seat](../local-model-seat/ship.md), [checkout-authors](../checkout-authors/ship.md).

## Exit criteria

OpenCode's edits count as progress and all land, setup time is not charged to the agent, a local model gets longer to read before its first edit, and OpenCode starts in a repository whose `.agents` folder holds only a committed plugin catalog. The owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
