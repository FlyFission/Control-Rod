# Trace: Control Room v2

| Claim | Where | Check |
|---|---|---|
| Expanded providers, cost summary & local inference strictly allowlisted | `services/api/src/usage-limits.ts`, `daemon/internal/runner/usage_codexbar.go`, `local_inference.go` | `services/api/test/usage-limits.test.ts`, `usage_codexbar_test.go`, `local_inference_test.go` |
| Postgres snapshot dedup, 30-day pruning, and `/usage/limits/history` | `services/api/src/db/migrations/030-control-room-v2.ts`, `usage-limits.ts` | `services/api/test/usage-limits.test.ts` |
| Provider pause & auto-resume at reset | `services/api/src/usage-limits.ts`, `apps/web/src/components/UsageLimits.tsx` | `usage-limits.test.ts`, `control-room.test.tsx` |
| 3-reading regression guard & loopback-only oMLX/Ollama probe | `daemon/internal/runner/usage_codexbar.go`, `local_inference.go` | `usage_codexbar_test.go`, `local_inference_test.go` |
| 7-module rack, presets, High-Contrast tokens, burndown SVG, and axe clean | `apps/web/src/pages/ControlRoom.tsx`, `components/control-room/*`, `design/tokens.css` | `control-room.test.tsx`, `contrast.test.ts`, `usage-limits.test.ts` |
| Electron tray icon, Quick View popover, quiet alerts & SwiftBar loopback auth | `apps/desktop/src/main/tray.ts`, `notifications.ts`, `tools/swiftbar/control-rod.30s.sh`, `services/api/src/auth.ts` | `apps/desktop/test/tray.test.ts`, `bash -n tools/swiftbar/control-rod.30s.sh` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

1. Each row above has passing automated verification.

## Source-lineage note

Local engineering evidence under the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
