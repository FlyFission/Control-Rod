# Trace: OpenCode seat

| Requirement | Change | Tests and checks | Disposition |
|---|---|---|---|
| OC-01 OpenCode runs author (outside a checkout) and intake work on macOS and Linux. | adapter, bridge | `TestOpencodeCommandIsTheBridge`, `TestOpencodeBridgeDrivesOneTurn` | implemented; live prompt not run |
| OC-02 No built-in OpenCode tool runs. | configuration, stream watchdog | `TestOpencodeConfigDeniesEveryBuiltIn`, `TestOpencodeBridgeFailsClosed`, `TestOpencodeToolNames` | implemented and tested; weakened controls fail the tests |
| OC-03 Commands are fenced and cannot read OpenCode's login. | command fence, denied data and cache folders | `TestOpencodeLinuxBridgeDrivesOneTurn`, `TestOpencodeCommandIsTheBridge` | implemented and measured on Linux |
| OC-04 The OpenCode process reads its login but not the other denied folders, and writes outside the workspace only where allowed. | process fence | `TestOpencodeLinuxBridgeDrivesOneTurn` | implemented and measured on Linux |
| OC-05 Only the bridge's own caller drives the tools. | bearer token | `TestOpencodeBridgeDrivesOneTurn` (unauthenticated call refused) | implemented and tested |
| OC-06 Open models only. | `opencodeModel` | `TestOpencodeModels`, `TestOpencodeRefusesWhatItCannotConfine`, `TestOpencodeBridgeArgs` | implemented and tested |
| OC-07 The app offers OpenCode. | `services/api` lists, `apps/web` lists | API and web suites | implemented and tested |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Fence this builds on: [grok-seat-linux](../grok-seat-linux/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

OpenCode runs author (outside a checkout) and intake work on macOS and Linux on open models, with every built-in tool denied by its own configuration, its four working tools served by Control Rod's bridge under the command fence, and the OpenCode process under the process fence (network only through the egress filter and the tool server, its login readable by it alone). The Linux fence is measured with a scripted OpenCode, a live run with a real OpenCode login passes on macOS and on Linux, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
