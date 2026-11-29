# Ship: Control Room v2

- **Shipped.** Modular 7-instrument Control Room (`/control-room`) with Postgres burndown history, refueling & wake-up timeline, actionable burn-rate pause/shift controls, High-Contrast Instrument Mode, local oMLX/Ollama throughput diagnostics, Electron machined tray + Quick View popover, SwiftBar macOS plugin, and deeper CodexBar daemon integration.
- **Not shipped.** Native macOS visual screenshot sign-off and Linux `bwrap` checker tests (verified in CI).

## Release decision

Non-trust. Open a pull request for CI verification and owner merge decision.

## Rollback

Revert the squash merge. Migration `029-control-room-v2.ts` includes `CONTROL_ROOM_V2_DOWN_SQL` to drop `usage_limit_snapshots` and `provider_pauses`.

## Monitoring

Watch `usage_limit_snapshots` table size (bounded by 30-day pruning) and local probe error logs if oMLX/Ollama ports are misconfigured.

## Signature

No trust-surface yes is required because no protected trust surface (`policies/`, `tests/redteam/`, `.github/`, `kernel/`, `docs/adr/`) is modified. Owner decisions from the 2026-11-28 design interview are recorded in [basis.md](basis.md).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

1. All CI jobs (`typescript`, `rust`, `go`, `python`, `licenses`, `change-records`, `sbom`) pass on the pull request.
2. Owner approves and merges.

## Source-lineage note

Local engineering evidence under the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
