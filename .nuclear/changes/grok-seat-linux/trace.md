# Trace: Grok CLI on Linux

| Requirement | Change | Tests and checks | Disposition |
|---|---|---|---|
| GL-01 Grok runs author (outside a checkout), intake and pre-check work on Linux. | adapter gates, Linux fence | `TestGrokIsConfinedOnMacOSAndLinux`, `TestGrokLinuxBridgeDrivesOneTurn` | implemented; live prompt not run |
| GL-02 Commands cannot read logins, the home folder or the run home, reach the network or a host socket, or write outside the role's targets. | command sandbox | `TestGrokLinuxCommandFence`, `TestGrokLinuxCheckerCommandFence` | implemented and measured |
| GL-03 The Grok process reaches only its proxy, reads only its named login files and never writes the workspace. | process sandbox, relay | `TestGrokLinuxProcessFence` | implemented and measured |
| GL-04 Only the verified program runs, and the start is confirmed. | `--ro-bind-fd`, `ConfirmSandbox` for the bridge | real Grok 1.0.106 through `Command` (E-03) | implemented, observed once |
| GL-05 A host that cannot fence refuses the run. | `grokFenceCheck`, `platformGrokFence` | `TestAwaitingConfinementIsRefused` (other platforms) | implemented and tested |
| GL-06 The macOS fence is unchanged. | profiles untouched; moved behind the interface | `TestGrokProfiles`, darwin vet | implemented; not run on a Mac in this change |
| GL-07 Linux users see Grok as available. | `apps/web` runtimes and agents lists | `setup.test.tsx`, `project-modal-repos.test.tsx` | implemented and tested |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Earlier record: [grok-seat](../grok-seat/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

Grok CLI runs author (outside a checkout), intake and pre-check work on Linux and WSL2 through the same ACP bridge as on macOS, with the two Seatbelt profiles replaced by two bubblewrap sandboxes that keep the same limits: Grok with no network but a relay to the host-allowlist proxy, reading only its named login files, never writing the workspace; each command with no network, no home folder, login or run home, and writes only where the role may write. The fence is measured on Linux with positive and weakened controls, a live prompt qualification passes on a Linux machine with a Grok login, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
