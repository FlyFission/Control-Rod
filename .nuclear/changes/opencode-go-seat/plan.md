# Plan: OpenCode Go as a confined seat

1. `daemon/internal/runner/models.json`: add `"opencode": "OpenCode-Go"` to `families` and register curated open-weight OpenCode Go models (`opencode-go/glm-5.3`, `opencode-go/kimi-k3`, `opencode-go/deepseek-v4-pro`, `opencode-go/qwen3.8-max`, `opencode-go/minimax-m3`, `opencode-go/glm-5.2`, `opencode-go/mimo-v2.6-pro`, and non-deciding flash tiers `opencode-go/glm-5.3-flash`, `opencode-go/deepseek-v4.1-flash`, `opencode-go/minimax-m3.1-flash`) with host `opencode.ai`.
2. `daemon/internal/runner/opencode_bridge.go`, `opencode_bridge_unix.go`, `opencode_bridge_other.go`: Seatbelt profile generator, per-run `OPENCODE_CONFIG` writer (provider locked to `opencode-go`, MCP/share/autoupdate off, role permissions), local `EgressFilter` (`opencode.ai:443`), isolated env (`HOME`, `XDG_CONFIG_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME`, `TMPDIR`, `OPENCODE_CONFIG`, `HTTP_PROXY`/`HTTPS_PROXY`), stream relay + explicit bridge result line.
3. `daemon/internal/runner/grok_bridge.go`: extend `bridgeExeIndex` to support `opencode-bridge` alongside `grok-bridge` for launch-by-digest.
4. `daemon/internal/runner/adapter_opencode.go`: implement `MacOSOnly`, `ConfinementGap` (empty on `darwin`), `AuthorLaunchQualified`, `ListOnSubscriptions`, `SelfConfinedChecker`, `ExitStatusUntrusted`, `ModelAllowed`, `LoginDir`/`LoginWritableFiles`/`LoginSessionDirs`, `Probe` (version + OpenCode Go auth/models), `PreflightCLI`, `Command` (launches `controlrod opencode-bridge`), `LaunchInfo`, `Normalize`, `TurnEnd`, `StreamLabel`, `StreamModel`, and `Providers` (`opencode`, `opencode-go`).
5. `daemon/cmd/controlrod/main.go`: register hidden `opencode-bridge` subcommand.
6. `services/api/src/{runtimes,run-attestation,work,subscriptions,checker-attempts,sandbox,pr-receipt,workflow-spec}.ts`: add `opencode` to `PINNABLE`, `RUNNABLE`, `CHECKER_ORDER`, `HOSTLESS`, `PROVIDERS`, `countedProvider`, and normalize `opencode-go` -> `opencode`.
7. `apps/web/src/lib/{runtimes,agents}.ts`: mark `opencode` as `runnable: true`, `MACOS_ONLY`, labeled `"OpenCode Go"`, backed by `registered("opencode")` models, and family `"OpenCode-Go"`.
8. Tests across daemon (`adapter_opencode_test.go`, `opencode_bridge_test.go`, updated `adapter_test.go`, `families_test.go`, `check_test.go`), API (`kernel-boundary.test.ts`, `runtimes.test.ts`, `run-attestation.test.ts`, `subscriptions.test.ts`, `wave2-assurance.test.ts`), and web (`setup.test.tsx`, `councilFlow.test.ts`, `newwork.test.tsx`, `lib.test.ts`).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

OpenCode Go runs author (outside a checkout), intake, and pre-check work on macOS through `controlrod opencode-bridge` under a Seatbelt profile, host-allowlist egress proxy (`opencode.ai`), and isolated `OPENCODE_CONFIG`; stays refused on non-macOS platforms, for checkout authoring, for network work, and for non-OpenCode-Go models; pre-checks count with registered OpenCode Go open-weight models under family `OpenCode-Go`; all workspace tests pass; and live macOS qualification is ready for owner sign-off.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
