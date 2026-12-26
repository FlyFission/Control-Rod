# Risk: Grok CLI on Linux

- **Mode:** Standard
- Execution owner: Claude Code, under the owner's 2026-12-08 instruction (see [basis](basis.md) D1).
- Decision owner: Ben Huffer. A trust surface is touched (`daemon/internal/runner/`), so the owner's recorded yes is required before merge.

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| L-01 | A command reads a login, the home folder, the run home or another run's folder. | Command sandbox: every denied folder and the run home emptied; `/run`, `/tmp`, `/var/tmp`, `TMPDIR` and `XDG_RUNTIME_DIR` emptied; only the workspace and the commands' own folder put back. | A read probe succeeding in `TestGrokLinuxCommandFence` or the live qualification. |
| L-02 | A command reaches the network or a host socket. | New network namespace with no route; runtime and temporary folders emptied. | A dial probe succeeding. |
| L-03 | A command writes outside the role's targets. | Root read-only; only the role's write folders and files, and the commands' folder, are writable. | A write probe changing a file on disk. |
| L-04 | The Grok process leaks its login or acts outside the fence. | No network but the relay to the host-allowlist proxy; its login folder is an empty folder with only the named files put back; the workspace read-only; the same allowlist, hook and log check as on macOS. | A probe reading a hook in the login folder, writing the workspace, or reaching a host port. |
| L-05 | The verified program is swapped between check and start. | The bridge passes the verified descriptor into the sandbox and bubblewrap mounts it at a fixed path; the daemon confirms a descendant of the bridge runs the verified file. | A start whose confirmation fails (the run is stopped). |
| L-06 | A host where bubblewrap cannot make namespaces starts Grok unfenced. | Preflight refuses with the fix; the bridge refuses without bubblewrap. | Any Grok start without bubblewrap. |

## Selected mode

- **Mode:** Standard
- Basis: a second implementation of an existing, measured fence behind the same adapter and gates; reversible by revert.

## Residual

- The Grok process can read the user's Grok login, because it must (as on macOS).
- Unix sockets that live outside the runtime and temporary folders (rare, for example under `/var/lib`) stay visible read-only; for commands the network namespace and missing write access do not stop a `connect()` to such a socket. The checker mount's seccomp filter is not applied to commands, because it would also break ordinary tools that use local sockets.
- Not yet run live with a Grok login on Linux (see [verification](verification.md)).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Earlier record: [grok-seat](../grok-seat/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

Grok CLI runs author (outside a checkout), intake and pre-check work on Linux and WSL2 through the same ACP bridge as on macOS, with the two Seatbelt profiles replaced by two bubblewrap sandboxes that keep the same limits: Grok with no network but a relay to the host-allowlist proxy, reading only its named login files, never writing the workspace; each command with no network, no home folder, login or run home, and writes only where the role may write. The fence is measured on Linux with positive and weakened controls, a live prompt qualification passes on a Linux machine with a Grok login, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
