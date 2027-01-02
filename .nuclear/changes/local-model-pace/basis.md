# Basis: time for local models to work

**Change slug:** `local-model-pace`
**Owner:** Ben Huffer
**Date:** 2027-01-02
**Decision this basis supports:** how long an agent may read before its first edit, what counts as an edit, and which committed `.agents` folder OpenCode may start beside.

## Mission / need

The first real card given to a local model was stopped by Control Rod, not by the model.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Build a local model that takes cards. | "Yes, start both tracks" | 2027-01-01, decision card in the project thread (23:51 UTC) | Fix what stops such a card. Merging needs the owner's recorded yes, because a protected path is touched. | Merging. |
| D2 | The new limits for local models: 100 tool calls and 25 minutes without an edit. | none: authoring agent's choice, open to the owner | 2027-01-02, this thread | Every other limit stays. | Hosted models. |

## Measured facts (a Mac, OpenCode 2.4.1, a local 35B model, 2027-01-02)

- A run was stopped with "40 tool calls over 10m42s with no file change or message". 68 seconds of that were setup and base tests. The model took about 15 seconds a step.
- The breaker counted `Edit` and `Write` as edits. OpenCode's tools are named `edit` and `write`, so its edits never counted.
- A local 27B model then worked for 28 minutes and wrote 13 files. OpenCode sent edits to one file in pairs, and two of the files were left broken. The bridge read a file, changed it and wrote all of it back with nothing keeping two edits apart. `TestOpencodeEditsSentTogetherAllLand` shows edits lost this way; that this is what broke the two files is likely, not proved.
- OpenCode refused this repository, because `.agents/plugins/marketplace.json` is committed in it. OpenCode takes only skills from `.agents`.

## Scope

In scope: `breaker.go`, `daemon.go`, `checkout_author.go`, `opencode_bridge_unix.go` in `daemon/internal/runner`. Out of scope: the speed and repetition limits, other agents' rules for `.agents`, the kernel, `spec/`, policies.

## Assumptions and invalidation triggers

| Assumption | Basis | Invalidation trigger |
|---|---|---|
| OpenCode loads nothing from `.agents/plugins`. | It looks for skills in `.agents`; its plugins live in `.opencode`. Project configuration and plugins are also off in the seat. | An OpenCode release that reads a catalog there. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). What this follows: [local-model-seat](../local-model-seat/ship.md), [checkout-authors](../checkout-authors/ship.md).

## Exit criteria

OpenCode's edits count as progress and all land, setup time is not charged to the agent, a local model gets longer to read before its first edit, and OpenCode starts in a repository whose `.agents` folder holds only a committed plugin catalog. The owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
