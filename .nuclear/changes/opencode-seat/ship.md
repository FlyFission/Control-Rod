# Ship: OpenCode seat

Release decision: **hold for the owner**. The bridge and the Linux fence are measured with a scripted OpenCode; no live run with an OpenCode login has been made, and the macOS profile has not run on a Mac.

## Signature

Owner (sole maintainer): not yet given. This change edits `daemon/internal/runner/`, a trust surface; it merges only after the owner's recorded yes.

## Known limits

- Live run with an OpenCode login not made on either platform (verification E-05); the macOS Seatbelt profile for OpenCode is unmeasured.
- No checkout authoring and no network work; OpenCode checks need an owner override, since it has no vendor family.
- OpenCode's model checks do not count toward the model registry until OpenCode models are registered in `models.json`.
- Builds on the Grok Linux fence change (`grok-seat-linux`); merge that first.
- Rollback: revert. OpenCode returns to listed and switched off; no stored data changes shape.
- Monitoring after merge: the first real OpenCode run on each platform ends with the bridge's result line; a built-in tool or a fence failure stops it.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Fence this builds on: [grok-seat-linux](../grok-seat-linux/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

OpenCode runs author (outside a checkout) and intake work on macOS and Linux on open models, with every built-in tool denied by its own configuration, its four working tools served by Control Rod's bridge under the command fence, and the OpenCode process under the process fence (network only through the egress filter and the tool server, its login readable by it alone). The Linux fence is measured with a scripted OpenCode, a live run with a real OpenCode login passes on macOS and on Linux, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
