# Plan: Grok CLI on Linux

1. `grok_bridge_unix.go`: the bridge takes a `grokFence` (process and command) instead of a Seatbelt runner; the macOS fence keeps the existing profiles (`grok_fence_darwin.go`).
2. `grok_fence_linux.go`: the two bubblewrap sandboxes, the host-side socket for the proxy, the in-sandbox relay (`GrokRelayMain`) and the preflight check.
3. `adapter_grok.go`: the confinement gap, author qualification and preflight become per platform; Grok leaves the macOS-only list.
4. `daemon.go`: launch confirmation for a bridged runtime looks at the bridge's descendants.
5. `cmd/controlrod`: hidden `grok-bridge-relay`.
6. Web, docs and site: Grok runs on macOS and Linux.
7. Tests: `grok_fence_linux_test.go` (probes with positive controls; the whole bridge through the real fence); the live qualification now builds on Linux too.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Earlier record: [grok-seat](../grok-seat/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

Grok CLI runs author (outside a checkout), intake and pre-check work on Linux and WSL2 through the same ACP bridge as on macOS, with the two Seatbelt profiles replaced by two bubblewrap sandboxes that keep the same limits: Grok with no network but a relay to the host-allowlist proxy, reading only its named login files, never writing the workspace; each command with no network, no home folder, login or run home, and writes only where the role may write. The fence is measured on Linux with positive and weakened controls, a live prompt qualification passes on a Linux machine with a Grok login, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
