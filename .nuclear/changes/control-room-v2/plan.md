# Plan: Control Room v2

1. **Wave 1 (Contracts, Postgres & API):** Add additive history, pause, summary, expanded providers, cost summary, and local inference schemas to `spec/api.tsp`, regenerate via `pnpm spec`, add Postgres migration `030-control-room-v2.ts`, and implement handlers in `services/api/src/usage-limits.ts`, `app.ts`, and `auth.ts`.
2. **Wave 2 (Web Control Room):** Upgrade `/control-room` to a 7-module customizable rack with Shift Presets, High-Contrast Instrument Mode, Tide Guide SVG burndown curves, Flighty refueling & wake-up timeline, Local Inference ("On-Site Generator") telemetry & degradation lamp, Hold Queue, Live Runs, and inline burn-rate pause/shift controls.
3. **Wave 3 (Desktop Tray & SwiftBar):** Add machined mini fuel-rod tray icon + Quick View popover + smart quiet alerts in `apps/desktop`, plus Apache-2.0 SwiftBar plugin in `tools/swiftbar/control-rod.30s.sh`.
4. **Wave 4 (Daemon Probes):** Expand CodexBar provider map, add 3-reading `regressionGuard` and opt-in `codexbar cost` allowlist reader in `daemon/internal/runner/usage_codexbar.go`, and add read-only loopback oMLX/Ollama probe in `daemon/internal/runner/local_inference.go`.
5. **Judge & PR:** Audit trust surfaces, verify cross-layer auth, run full typecheck/build/test suites, and open PR for CI and owner review.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

As in [basis](basis.md#exit-criteria).

## Source-lineage note

Local engineering evidence under the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
