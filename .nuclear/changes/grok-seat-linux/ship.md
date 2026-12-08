# Ship: Grok CLI on Linux

Release decision: **hold for the owner**. The fence is measured on Linux with controls; a live prompt with a Grok login has not been run on Linux.

## Signature

Owner (sole maintainer): not yet given. This change edits `daemon/internal/runner/`, a trust surface; it merges only after the owner's recorded yes.

## Known limits

- Live qualification with a Grok login on Linux not run yet (verification E-05).
- Unix sockets outside the runtime and temporary folders stay connectable by commands (risk residual).
- As on macOS: no checkout authoring and no network work; commands cannot read the home folder, so tools installed only there are unavailable to them.
- Windows outside WSL2 keeps Grok listed and switched off.
- Rollback: revert. Grok returns to macOS only; no stored data changes shape.
- Monitoring after merge: the first real Grok run on a Linux machine ends with a result line; any fence probe failure stops it.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Earlier record: [grok-seat](../grok-seat/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

Grok CLI runs author (outside a checkout), intake and pre-check work on Linux and WSL2 through the same ACP bridge as on macOS, with the two Seatbelt profiles replaced by two bubblewrap sandboxes that keep the same limits: Grok with no network but a relay to the host-allowlist proxy, reading only its named login files, never writing the workspace; each command with no network, no home folder, login or run home, and writes only where the role may write. The fence is measured on Linux with positive and weakened controls, a live prompt qualification passes on a Linux machine with a Grok login, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
