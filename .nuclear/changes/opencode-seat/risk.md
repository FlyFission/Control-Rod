# Risk: OpenCode seat

- **Mode:** Standard
- Execution owner: Claude Code, under the owner's 2026-12-08 instruction (see [basis](basis.md) D1).
- Decision owner: Ben Huffer. A trust surface is touched (`daemon/internal/runner/`), so the owner's recorded yes is required before merge.

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| O-01 | OpenCode runs a built-in tool (shell, file, web) inside its own process. | Configuration denies every tool but the bridge's; project and user configuration, skills and plugins do not load; the bridge stops the run at the first other `tool_use`; the process fence holds whatever runs. | `TestOpencodeBridgeFailsClosed` failing, or a live run listing a built-in tool. |
| O-02 | A command reads OpenCode's login or the home folder. | Commands run under the command fence (as for Grok); OpenCode's data and cache folders and their link targets are denied to commands. | `TestOpencodeLinuxBridgeDrivesOneTurn` or the command fence tests failing. |
| O-03 | The OpenCode process reaches a host it should not, or writes the workspace. | Process fence: network only through the egress filter (provider hosts and the model list) and the tool server; workspace read-only. | A fence probe failing. |
| O-04 | Another local program drives the tool server. | Loopback only, and a 24-byte bearer token per run; a request without it is refused. | The unauthenticated call in the bridge tests succeeding. |
| O-05 | A frontier model runs under OpenCode and is counted as another family. | Open models only; vendor model names refused; OpenCode has no family, so a check by it needs an owner override. | `TestOpencodeModels` failing. |
| O-06 | The verified program is swapped between check and start. | Same launch by descriptor and confirmation as for Grok. | A failed confirmation (the run stops). |

## Selected mode

- **Mode:** Standard
- Basis: a new adapter on an existing, measured fence; reversible by revert.

## Residual

- The OpenCode process can read and write its own login, because it must.
- The macOS profile has not been run on a Mac.
- No live run with a real OpenCode login yet, on either platform.
- As for Grok on Linux, Unix sockets outside the runtime and temporary folders stay connectable by commands.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Fence this builds on: [grok-seat-linux](../grok-seat-linux/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

OpenCode runs author (outside a checkout) and intake work on macOS and Linux on open models, with every built-in tool denied by its own configuration, its four working tools served by Control Rod's bridge under the command fence, and the OpenCode process under the process fence (network only through the egress filter and the tool server, its login readable by it alone). The Linux fence is measured with a scripted OpenCode, a live run with a real OpenCode login passes on macOS and on Linux, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
