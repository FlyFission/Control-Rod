# Plan: time for local models to work

1. `breaker.go`: count `edit` and `write`; start the no-progress clock when the agent starts; longer no-progress limits for a local model.
2. `daemon.go`: use them.
3. `checkout_author.go`: let OpenCode start beside a `.agents` folder that holds only a committed `plugins/marketplace.json`.
4. `opencode_bridge_unix.go`: one file change at a time.
5. Tests for each.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). What this follows: [local-model-seat](../local-model-seat/ship.md), [checkout-authors](../checkout-authors/ship.md).

## Exit criteria

OpenCode's edits count as progress and all land, setup time is not charged to the agent, a local model gets longer to read before its first edit, and OpenCode starts in a repository whose `.agents` folder holds only a committed plugin catalog. The owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
