# Basis: local models that take cards

**Change slug:** `local-model-seat`
**Owner:** Ben Huffer
**Date:** 2027-01-01
**Decision this basis supports:** whether a model on the person's own model server may write a card's work, and how that work is checked.

## Mission / need

Every agent that can take a card today uses a hosted model, so work stops at a usage limit or without internet. People with capable computers already run good open models on them. Control Rod could show those models and chat with them, and could not give them work.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Make Control Rod the all-day workspace, and build a local model that takes cards. | "Yes, start both tracks" | 2027-01-01, decision card in the project thread (23:51 UTC) | The option he picked read: I ready the open pull requests and build a local model that takes cards; the December 8 direction gets rewritten; merges still need your yes. So: build this change and write ADR 0028. | Merging: protected paths are touched, so the owner's recorded yes is needed. |
| D2 | The server must be on the same computer. | none: authoring agent's choice, open to the owner | 2027-01-01, this thread | The same rule Chat has. Pairing computers is a later change with its own record. | Model servers on other machines. |
| D3 | Work by a local model is judged by the vendor of its open weights, so another vendor's check counts. | none: authoring agent's choice, open to the owner | 2027-01-01, this thread | Without it every local card stops at its check, because OpenCode has no family. | The checker's side, which never gets this reading. |

## Measured facts (Linux x86_64 container, 2027-01-01)

- OpenCode 1.19.6 (`opencode-ai`) and 2.7.0 (`@opencode/cli`), each with the seat's configuration and a stand-in model server, offer the model the bridge's tools and no others, and finish with every outside connection refused.
- 2.7.0 reads the 1.x configuration the seat writes, and prints the same JSON lines.
- 2.x talks to a shared background service unless told otherwise. `--standalone` gives a run its own server on a random port; `serve --port N` with `run --server` gives it a chosen one. 1.x takes `run --port N`.
- A call to a tool that does not exist runs nothing. 1.19.6 answers "Model tried to call unavailable tool", 2.7.0 "No tool named ... is currently available". Before this change either ended the run.

## Scope

In scope: `daemon/internal/runner` (local provider, model endpoint in the bridge, OpenCode's own server port, the missed-tool rule, `local_families`), `services/api` (the author's family), ADR 0028 and a note in ADR 0026, docs, this packet. Out of scope: the kernel, `spec/`, policies, other computers, local checkers, the local-only data lanes.

## Assumptions and invalidation triggers

| Assumption | Basis | Invalidation trigger |
|---|---|---|
| A model's listed name says whose weights it is. | The person loaded it and named the server. Mixed, distilled or unclear names get no family. | A local server that gives a hosted model an open model's name. |
| The port the bridge picks is still free when OpenCode binds it. | Picked moments before; OpenCode fails to start otherwise, and the run ends. | Repeated start failures. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Seat this extends: [opencode-seat](../opencode-seat/ship.md), [checkout-authors](../checkout-authors/ship.md). One family table: [kernel-boundary](../kernel-boundary/ship.md). Direction: [ADR 0028](../../../docs/adr/0028-all-day-workspace.md).

## Exit criteria

A card whose author is OpenCode with a `local/NAME` model is written by that model on the model server the person named on the same computer, with the internet off, behind the fences OpenCode already has and with that server as the run's only destination. OpenCode starts on macOS. Another vendor's agent can check the work and have the check count, when the model's name plainly says whose open weights it is. A local model never counts as the check. One real issue has been finished this way on a Mac, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
