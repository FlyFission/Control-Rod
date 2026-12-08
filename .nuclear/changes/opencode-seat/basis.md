# Basis: OpenCode seat

**Change slug:** `opencode-seat`
**Owner:** Ben Huffer
**Date:** 2026-12-08
**Decision this basis supports:** whether OpenCode leaves `AwaitingConfinement` on macOS and Linux, run through a Control Rod bridge that serves its tools.

## Mission / need

OpenCode is one of the built-in council seats the owner named (project memory, core vision) and the only one still listed but never run. It is the seat for open models (GLM, DeepSeek, Kimi and others), which no other seat serves. The owner asked for the council gaps to be closed (2026-12-08, project chat: "Execute all of these, especially any that dont need my permission").

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Close the council gaps, the OpenCode seat among them. | "Execute all of these, especially any that dont need my permission, I am going to bed" | 2026-12-08, Control Rod project chat | Build the change and leave it ready for review. | Merging: this record touches a trust surface (`daemon/internal/runner/`) and needs the owner's recorded yes. |
| D2 | Serve OpenCode's tools from the bridge over MCP and deny all its built-in tools, rather than wrapping OpenCode's own tools. | none: authoring agent's choice, open to the owner | 2026-12-08, this thread | OpenCode runs its tools in its own process (its ACP mode does not delegate them), so the only way to give each command its own fence is to own the tools. | The Grok bridge. |
| D3 | Open models only; a seat with no model runs `opencode/big-pickle`. | none: authoring agent's choice, open to the owner | 2026-12-08, this thread | Claude, GPT, Gemini and Grok have their own seats and families; keeping them out of OpenCode keeps vendor families honest. The free Zen model lets a new seat run with no paid provider. | Registering OpenCode models for counted checks. |

## Measured facts (this container, Linux x86_64, OpenCode 1.19.6 from npm `opencode-ai`, 2026-12-08)

- `opencode run --format json` prints one JSON object per line (`tool_use`, `step_start`, `step_finish`, `text`, `reasoning`, `error`); a tool appears only when it has finished.
- With `OPENCODE_CONFIG_CONTENT` setting `permission: {"*": "deny", "controlrod_*": "allow"}`, `opencode debug agent build` lists every built-in tool as off.
- OpenCode sends loopback MCP traffic through `HTTPS_PROXY` unless `NO_PROXY` names `127.0.0.1`; with it, real OpenCode inside the Linux fence called the bridge's `initialize` and `tools/list`, and its model call stopped only at this container's own network block.
- At start OpenCode fetches its model list from `models.opencode.ai`.
- `opencode models` with no login lists OpenCode Zen's free models, among them `opencode/big-pickle`.

## Scope

In scope: `daemon/internal/runner` (bridge, MCP tool server, process fence for OpenCode on both platforms, adapter), `daemon/cmd/controlrod` (hidden `opencode-bridge`), `services/api` (OpenCode pinnable and runnable), `apps/web` (OpenCode runnable, open-model list), docs and site, and this packet. Out of scope: checkout authoring and network work for OpenCode, a vendor family for OpenCode, the kernel, policies, spec, ADRs.

## Assumptions and invalidation triggers

| Assumption | Basis | Invalidation trigger |
|---|---|---|
| OpenCode honours `permission` deny for every built-in tool. | Measured with `opencode debug agent build`; the bridge also stops the run on any non-bridge `tool_use`. | A run where a built-in tool appears (the run stops) or a newer OpenCode that renames the key. |
| OpenCode keeps its login in its data folder. | `auth.json` in `~/.local/share/opencode`; a login linked outside is refused. | A newer OpenCode that moves the login (the run fails to sign in; nothing leaks). |
| The macOS Seatbelt profile for OpenCode is enough for it to start. | Same shape as Grok's measured profile. | A Mac run where OpenCode cannot start. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Fence this builds on: [grok-seat-linux](../grok-seat-linux/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

OpenCode runs author (outside a checkout) and intake work on macOS and Linux on open models, with every built-in tool denied by its own configuration, its four working tools served by Control Rod's bridge under the command fence, and the OpenCode process under the process fence (network only through the egress filter and the tool server, its login readable by it alone). The Linux fence is measured with a scripted OpenCode, a live run with a real OpenCode login passes on macOS and on Linux, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
