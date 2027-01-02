# Ship: local models that take cards

Release decision: **waiting for the owner's yes**.

## Signature

| Field | Entry |
|---|---|
| Surface | `daemon/internal/runner/`, `docs/adr/`, `scripts/` |
| Decision | Merge local models that take cards, and ADR 0028 |
| Question | not asked yet |
| Answer | pending |

## Known limits

- The model server must be on the same computer as Control Rod.
- The check on local work still uses a hosted model and the internet.
- The data lanes that stay on this computer do not admit local models yet.
- Listing the models asks the server for its list at each probe. A server that loads a model to answer that will load it.
- OpenCode 1.x on macOS is covered by tests of its arguments and profile, and has not been run there.
- Rollback: revert. No stored data changes shape.
- Monitoring after merge: the first local card on each platform ends with a patch, and its egress record names one destination.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Seat this extends: [opencode-seat](../opencode-seat/ship.md), [checkout-authors](../checkout-authors/ship.md). One family table: [kernel-boundary](../kernel-boundary/ship.md). Direction: [ADR 0028](../../../docs/adr/0028-all-day-workspace.md).

## Exit criteria

A card whose author is OpenCode with a `local/NAME` model is written by that model on the model server the person named on the same computer, with the internet off, behind the fences OpenCode already has and with that server as the run's only destination. OpenCode starts on macOS. Another vendor's agent can check the work and have the check count, when the model's name plainly says whose open weights it is. A local model never counts as the check. One real issue has been finished this way on a Mac, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
