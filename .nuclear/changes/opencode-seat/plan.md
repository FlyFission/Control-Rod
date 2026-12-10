# Plan: OpenCode seat

1. `opencode_bridge.go`: the configuration (all built-in tools denied, one MCP server), the environment, the macOS process profile, the model rules and the stream parser.
2. `opencode_bridge_unix.go`: the bridge (`OpencodeBridgeMain`), the MCP tool server with a bearer token, the four tools under the command fence, the stream watchdog and the result line.
3. `grok_fence_darwin.go`, `grok_fence_linux.go`: `OpencodeProcess` on both fences; the Linux relay carries two ports.
4. `adapter_opencode.go`: probe, preflight, command, model rules, stream events; the confinement gap closes on macOS and Linux.
5. `cmd/controlrod`: hidden `opencode-bridge`.
6. `services/api`, `apps/web`: OpenCode pinnable and runnable, with an open-model list.
7. Docs and site.
8. Tests: scripted OpenCode through a pass fence and through the real Linux fence; fail-closed cases; adapter refusals; model rules.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Fence this builds on: [grok-seat-linux](../grok-seat-linux/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

OpenCode runs author (outside a checkout) and intake work on macOS and Linux on open models, with every built-in tool denied by its own configuration, its four working tools served by Control Rod's bridge under the command fence, and the OpenCode process under the process fence (network only through the egress filter and the tool server, its login readable by it alone). The Linux fence is measured with a scripted OpenCode, a live run with a real OpenCode login passes on macOS and on Linux, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
