# Basis: OpenCode Go as a confined seat

**Change slug:** `opencode-go-seat`
**Owner:** Ben Huffer
**Date:** 2026-12-01
**Decision this basis supports:** whether OpenCode (pinned to OpenCode Go open-weight models) leaves `AwaitingConfinement` on macOS and takes author, intake and checker seats.

## Mission / need

The owner (2026-12-01) directed implementing the OpenCode Go agent seat (deferring the macOS oMLX local model toggle to a separate phase), confining OpenCode (`opencode` + `opencode-go` provider) with macOS Seatbelt + `OPENCODE_CONFIG` isolation and pinned OpenCode Go models in `models.json`.

## Design basis

- OpenCode (`opencode`) is a multi-provider coding CLI whose headless command is `opencode run --format json --model <provider>/<model> <prompt>`. By default it has no OS sandbox and can reach any configured provider, MCP server, or host.
- OpenCode Go (`opencode-go` provider, API at `opencode.ai/zen/go/v1/...`) is a curated subscription plan that includes leading open-weight coding models (GLM, Kimi, DeepSeek, Qwen, MiniMax, MiMo) as well as a few closed models from Anthropic/OpenAI/Google/xAI.
- To preserve Control Rod's vendor-family independence invariant (ADR 0024, `kernel-boundary`), Control Rod's confined `opencode` seat strictly pins OpenCode to OpenCode Go's open-weight models only (refusing Claude, GPT, Gemini, Grok, and unregistered models via `ModelAllowed` and `models.json`), locks the per-run `OPENCODE_CONFIG` to `"enabled_providers": ["opencode-go"]` with `"mcp": {}`, `"share": "disabled"`, `"autoupdate": false`, and routes all outbound network through Control Rod's local `EgressFilter` (`opencode.ai:443` only).
- On macOS, the daemon starts its hidden `controlrod opencode-bridge` command, which writes the run's isolated `opencode.json` in `RunHome`, starts `EgressFilter`, and launches the digest-verified `opencode` binary under a macOS Seatbelt profile that denies `~` and all policy-denied paths, reopens only the workspace, `RunHome`, `exe`, and OpenCode's auth files in `~/.local/share/opencode/`, restricts writes to the role's allowed targets (workspace for author/intake; verdict files and `scratch/evidence` for pre-check), denies Keychain/desktop escalation programs and services, and denies all outbound network except `localhost:<proxyPort>`.
- On non-macOS platforms, OpenCode remains listed with a non-empty `ConfinementGap()` and is never started, matching `agy-seat` and `grok-seat`.

## Scope

In scope: `daemon/internal/runner` (`adapter_opencode.go`, `opencode_bridge.go`, `opencode_bridge_unix.go`, `opencode_bridge_other.go`, `grok_bridge.go` shared `bridgeExeIndex`, `models.json`, tests), `daemon/cmd/controlrod/main.go` (hidden `opencode-bridge` command), `services/api/src/{runtimes,run-attestation,work,subscriptions,checker-attempts,sandbox,pr-receipt,workflow-spec}.ts` and tests, `apps/web/src/lib/{runtimes,agents}.ts` and tests, and this change record.

Out of scope: protected trust surfaces (`kernel/`, `policies/`, `tests/redteam/`, `.github/`, `spec/` major versions, `docs/adr/`); oMLX local model toggle (deferred); OpenCode in a repository checkout or with custom network hosts; Linux/Windows confinement.

## Assumptions and invalidation triggers

| Assumption | Basis | Invalidation trigger |
|---|---|---|
| `OPENCODE_CONFIG` and `XDG_CONFIG_HOME` override user config and restrict providers to `opencode-go` with MCP disabled. | OpenCode CLI v1/v2 config specification (`enabled_providers`, `permission`, `mcp`). | Live macOS qualification showing a user config or non-Go provider loading. |
| Seatbelt confines the `opencode` process and its child commands to the role's write targets and `localhost:<proxyPort>`. | Same Seatbelt profile primitives qualified in `grok-seat` and `agy-seat`. | Any canary read, write-outside, or direct network escape in live macOS qualification. |
| Only open-weight OpenCode Go models are registered and allowed. | `models.json` + `opencodeAdapter.ModelAllowed` + `AcceptObserved`. | Any Anthropic/OpenAI/Google/xAI model accepted on `opencode`. |
| macOS only. | Seatbelt profiles are macOS-only. | Not applicable: other platforms stay refused. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

OpenCode Go runs author (outside a checkout), intake, and pre-check work on macOS through `controlrod opencode-bridge` under a Seatbelt profile, host-allowlist egress proxy (`opencode.ai`), and isolated `OPENCODE_CONFIG`; stays refused on non-macOS platforms, for checkout authoring, for network work, and for non-OpenCode-Go models; pre-checks count with registered OpenCode Go open-weight models under family `OpenCode-Go`; all workspace tests pass; and live macOS qualification is ready for owner sign-off.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
