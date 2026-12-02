# Risk: OpenCode Go as a confined seat

- **Mode:** Standard
- Execution owner: Antigravity under the owner's 2026-12-01 instruction.
- Decision owner: Ben Huffer. No protected trust surface is touched.

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | OpenCode or a tool command reads user logins, the home folder, or another run, or reaches arbitrary network hosts. | `opencode-bridge` runs `opencode` under a macOS Seatbelt profile denying all policy-denied paths and temp prefixes, denying Keychain/desktop escalation programs and services, and denying all `network-outbound` except `localhost:<proxyPort>` where `EgressFilter` allows only `opencode.ai:443`. | Any canary read or network escape in unit tests or macOS qualification. |
| R-02 | OpenCode writes outside the role's allowed targets (especially during a blind pre-check). | Seatbelt `(deny file-write*)` reopens only `RunHome` plus workspace (author/intake) or verdict files + `scratch/evidence` (pre-check). `OPENCODE_CONFIG` also sets role-specific tool permissions. | Any write outside allowed targets. |
| R-03 | OpenCode routes to Anthropic/OpenAI/Google/xAI models, breaking vendor-family independence (ADR 0024). | `models.json` registers only open-weight OpenCode Go models under family `OpenCode-Go`; `opencodeAdapter.ModelAllowed` refuses any model not in that registered set; `OPENCODE_CONFIG` pins `enabled_providers: ["opencode-go"]` and pins `model`; `EgressFilter` allows only `opencode.ai:443`. | Any closed-vendor or unregistered model admitted or observed. |
| R-04 | User OpenCode config, MCP servers, or workspace instruction files contaminate a run. | Isolated per-run `HOME`, `XDG_CONFIG_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME`, `TMPDIR`, and explicit `OPENCODE_CONFIG` with `"mcp": {}`, `"autoupdate": false`, `"share": "disabled"`. Upward instruction file check refuses planted `AGENTS.md`/`CLAUDE.md`/`.opencode` in readable workspace ancestors. | Any user config or MCP server observed in a run. |
| R-05 | Unverified binary launched instead of digest-checked `opencode`. | `bridgeExeIndex` places the verified path after `--`; `parseOpenCodeBridgeArgs` refuses non-absolute paths or non-`run` invocations. | An unverified launch starting. |
| R-06 | Silent exit 0 on a failed/aborted OpenCode turn reads as success. | `ExitStatusUntrusted() = true`; `opencode-bridge` emits an explicit result line and `TurnEnd` requires a clean completion event; any error or missing result fails the run. | A failed or truncated turn read as success. |
| R-07 | Checkout or custom-network work is dispatched to OpenCode and fails. | API `HOSTLESS` and `CHECKOUT_AUTHORS` exclude `opencode`; daemon `opencodeBridgeFor` refuses both. | A checkout or named-host run claimed by `opencode`. |

## Selected mode

- **Mode:** Standard
- Basis: new runtime confinement adapter following the established `grok-seat` / `agy-seat` pattern, macOS-only, reversible by revert, zero trust-surface edits.

## Residual

- The OpenCode process itself can read its auth files in `~/.local/share/opencode/` (required for sign-in without Control Rod ever reading or copying credentials, per ADR 0021). Its outbound network is restricted to `opencode.ai:443`.
- Live macOS Seatbelt qualification (`TestOpenCodeQualification`, opt-in on `darwin`) cannot run on this Linux devbox and must be executed on the owner's Mac before production reliance.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

OpenCode Go runs author (outside a checkout), intake, and pre-check work on macOS through `controlrod opencode-bridge` under a Seatbelt profile, host-allowlist egress proxy (`opencode.ai`), and isolated `OPENCODE_CONFIG`; stays refused on non-macOS platforms, for checkout authoring, for network work, and for non-OpenCode-Go models; pre-checks count with registered OpenCode Go open-weight models under family `OpenCode-Go`; all workspace tests pass; and live macOS qualification is ready for owner sign-off.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
