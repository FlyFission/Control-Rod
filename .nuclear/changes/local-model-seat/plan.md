# Plan: local models that take cards

1. `opencode_local.go`: the named server (`CONTROLROD_LOCAL_MODEL_URL`, else Chat's server), address rules, model list, name rules.
2. `opencode_local_unix.go`: the bridge's model endpoint. It takes chat requests behind the run's token, sets the chosen model, and passes them through the run's egress filter.
3. `opencode_bridge*.go`: provider configuration, one OpenCode server per run for 1.x and 2.x, the missed-tool rule.
4. `grok_fence_*.go`: whether a fence has a loopback of its own; on macOS one more port.
5. `adapter_opencode.go`: local models in the probe, the run's only host, no local checker.
6. `models.json` and `services/api`: the vendor of an author's open weights.
7. ADR 0028, docs, tests, a live run on a Mac.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Seat this extends: [opencode-seat](../opencode-seat/ship.md), [checkout-authors](../checkout-authors/ship.md). One family table: [kernel-boundary](../kernel-boundary/ship.md). Direction: [ADR 0028](../../../docs/adr/0028-all-day-workspace.md).

## Exit criteria

A card whose author is OpenCode with a `local/NAME` model is written by that model on the model server the person named on the same computer, with the internet off, behind the fences OpenCode already has and with that server as the run's only destination. OpenCode starts on macOS. Another vendor's agent can check the work and have the check count, when the model's name plainly says whose open weights it is. A local model never counts as the check. One real issue has been finished this way on a Mac, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
