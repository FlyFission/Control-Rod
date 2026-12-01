# Trace: OpenCode Go as a confined seat

| Requirement | Change | Tests and checks | Disposition |
|---|---|---|---|
| OC-01 OpenCode Go runs author (outside a checkout), intake, and pre-check work on macOS through `controlrod opencode-bridge`. | `adapter_opencode.go`, `opencode_bridge.go`, `opencode_bridge_unix.go`, `opencode_bridge_other.go`, `daemon/cmd/controlrod/main.go` | `TestOpenCodeCommandIsTheBridge`, `TestOpenCodeBridgeDrivesTurnAndFailsClosed` | implemented and unit-tested; live macOS qualification pending on Mac |
| OC-02 Seatbelt profile denies logins, home folder, other runs, Keychain/desktop escalation, writes outside role targets, and direct network. | `opencodeProcessProfile` in `opencode_bridge.go` | `TestOpenCodeProfilesAndConfig` | implemented and unit-tested |
| OC-03 Per-run read-only `OPENCODE_CONFIG` locks `enabled_providers` to `["opencode-go"]`, disables MCP/share/autoupdate, and scopes checker edits. | `opencodeConfigJSON`, `opencodeBridgeEnv`, `opencodeProcessProfile` | `TestOpenCodeProfilesAndConfig`, `TestOpenCodeBridgeDrivesTurnAndFailsClosed` | implemented and unit-tested |
| OC-04 Only a digest-verified `opencode run ...` starts. | `bridgeExeIndex` in `grok_bridge.go`, `parseOpenCodeBridgeArgs` | `TestOpenCodeCommandIsTheBridge`, `TestOpenCodeBridgeArgsValidation` | implemented and tested |
| OC-05 Only curated open-weight OpenCode Go models run under family `OpenCode-Go`; closed-vendor models are refused. | `models.json`, `opencodeGoModelAllowed`, `ModelAllowed` | `TestOpenCodeRefusesWhatItCannotConfine`, `TestOpenCodeVersionLoginModelsAndStream`, `TestModelsJSONHoldsTheOneVendorFamilyTable`, `kernel-boundary.test.ts` | implemented and tested |
| OC-06 Failed or truncated turns fail closed even on exit 0. | `ExitStatusUntrusted`, `runOpenCodeBridge`, `TurnEnd` | `TestOpenCodeBridgeDrivesTurnAndFailsClosed`, `TestOpenCodeVersionLoginModelsAndStream` | implemented and tested |
| OC-07 Checkout and custom-network work are refused and not offered to OpenCode Go. | API `HOSTLESS`, `CHECKOUT_AUTHORS`; daemon `opencodeBridgeFor` | `TestOpenCodeRefusesWhatItCannotConfine`, `newwork.test.tsx`, API tests | implemented and tested |
| OC-08 OpenCode Go is pinnable, runnable, counted for pre-checks, listed on Subscriptions, and shown as macOS-only in web UI. | `services/api/src/{runtimes,run-attestation,work,subscriptions,checker-attempts,sandbox,pr-receipt,workflow-spec}.ts`, `apps/web/src/lib/{runtimes,agents}.ts` | `setup.test.tsx`, `councilFlow.test.ts`, `newwork.test.tsx`, API tests | implemented and tested |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

OpenCode Go runs author (outside a checkout), intake, and pre-check work on macOS through `controlrod opencode-bridge` under a Seatbelt profile, host-allowlist egress proxy (`opencode.ai`), and isolated `OPENCODE_CONFIG`; stays refused on non-macOS platforms, for checkout authoring, for network work, and for non-OpenCode-Go models; pre-checks count with registered OpenCode Go open-weight models under family `OpenCode-Go`; all workspace tests pass; and live macOS qualification is ready for owner sign-off.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
