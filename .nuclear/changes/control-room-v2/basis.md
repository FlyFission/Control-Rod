# Basis: Control Room v2 (Modular Telemetry, Burndown, Local oMLX, Desktop Tray & SwiftBar)

**Change slug:** `control-room-v2`
**Related risk record:** `risk.md`
**Owner:** Ben Huffer
**Date:** 2026-11-28
**Status:** Ready for pull request review.

## Mission / need

Elevate Control Rod's `/control-room` from two static modules into a best-in-class, on-brand ISA-101 nuclear control room across Web, Desktop, and Daemon:
1. Predictive quota burndown curves (backed by Postgres snapshots), unified refueling & wake-up timeline, council headroom readiness, actionable burn-rate pace-down/pause controls, and an optional High-Contrast Instrument Mode.
2. Local inference ("On-Site Generator") telemetry for oMLX / Ollama (`TG/PP tok/s`, `TTFT`, KV/prefix cache hit %, throughput degradation lamp) and practical token-rate optimization hints.
3. Native Electron menu bar / system tray with machined fuel-rod icon, Quick View popover, smart quiet alerts, and a lightweight SwiftBar macOS plugin sharing `GET /control-room/summary`.
4. Deeper CodexBar (MIT) daemon integration (`codexbar cost`, expanded provider map, 3-reading regression guard) plus read-only local oMLX/Ollama probe.

## Owner decisions (2026-11-28 interview)

| # | Decision | Choice |
|---|---|---|
| D1 | Scope | Full 3-phase plan (Web + Desktop/SwiftBar + Daemon) executed in clean phases. |
| D2 | Visual discipline & terminology | Strict ISA-101 calm + optional High-Contrast Instrument Mode; authentic & understated nuclear terms paired with plain English (*Fuel reserve*, *Refueling in X*, *Burn rate*, *Margin low*, *All reserves depleted*). |
| D3 | Burn-rate actionability | Inline burn-rate flag + 1-click "Pause new runs on this provider" (pace down) + quick "Switch model / shift seat" action. |
| D4 | History storage | Control plane Postgres (`usage_limit_snapshots`), bounded 30-day retention. |
| D5 | Place boundaries | Keep `/plant` and `/today` distinct; `/control-room` is the modular telemetry & quota cockpit. |
| D6 | Desktop & macOS menu bar | Native Electron tray icon + Quick View popover + SwiftBar macOS plugin (`tools/swiftbar/control-rod.30s.sh`) sharing `GET /control-room/summary`. |
| D7 | Local inference & daemon | Deeper CodexBar (`codexbar cost`, expanded provider map, 3-reading regression guard) + read-only oMLX/Ollama `tok/s` & KV cache probe + token-rate optimization diagnostics. |
| D8 | Execution & PR | Subagent-driven implementation with orchestrator verification, then open PR towards a clean merge. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

1. `pnpm spec` regenerates with no drift; API, Web, Desktop, and Go tests pass.
2. No trust-surface files (`policies/`, `tests/redteam/`, `.github/`, `kernel/`, `docs/adr/`) are edited.
3. No login token or prompt text is read, stored, or sent by Control Rod.

## Source-lineage note

Local engineering evidence under the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
