# Risk: time for local models to work

- **Mode:** Standard
- Execution owner: Claude Code, under the owner's 2027-01-01 decision (see [basis](basis.md) D1).
- Decision owner: Ben Huffer. A protected path is touched (`daemon/internal/runner/`), so the owner's recorded yes is required before merge.

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| P-01 | A runaway local model runs longer. | The speed, repetition and run-time limits are unchanged, and a local model costs no usage. | `TestLocalModelsGetLongerToReadAndKeepTheOtherLimits` failing. |
| P-02 | `.agents` brings in a skill, hook or plugin. | An exact allow-list: one folder, one file, real folders, a plain file, as the card's starting commit holds it, for OpenCode only. | `TestOpencodeTakesACheckoutWithOnlyAPluginCatalog` or `TestCheckoutAuthorRefusals` failing. |
| P-03 | A failed edit counts as progress. | Unchanged: an edit counts only once it succeeded. | `TestOnlyASucceededEditCountsAsProgress` failing. |
| P-04 | One slow file call holds up the others. | Only file calls wait, and each is a small read or write. Commands are not held. | `TestOpencodeEditsSentTogetherAllLand` failing. |

## Selected mode

- **Mode:** Standard
- Basis: small changes to existing limits; reversible by revert.

## Residual

- A shell command that changes a file while an edit to it is under way can still collide with it.
- A local model that only reads uses the computer for up to 25 minutes before it is stopped.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). What this follows: [local-model-seat](../local-model-seat/ship.md), [checkout-authors](../checkout-authors/ship.md).

## Exit criteria

OpenCode's edits count as progress and all land, setup time is not charged to the agent, a local model gets longer to read before its first edit, and OpenCode starts in a repository whose `.agents` folder holds only a committed plugin catalog. The owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
