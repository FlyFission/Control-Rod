# Risk: Control Room v2

- **Mode:** Standard
- Execution owner: authoring agent.
- Decision owner: Ben Huffer. No trust-surface file (`policies/`, `tests/redteam/`, `.github/`, `kernel/`, `docs/adr/`) is edited.
- Scope: additive TypeSpec endpoints in `spec/api.tsp` + regenerated artifacts, Postgres migration `029-control-room-v2.ts`, API usage/summary routes, Web `/control-room` modular instruments & High-Contrast tokens, Desktop tray/Quick View & SwiftBar plugin, and Daemon CodexBar/oMLX read-only probes.

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | CodexBar cost or local oMLX/Ollama probes leak tokens, prompts, or PII into Control Rod. | Strict allowlist structs keep only numeric/enum/bounded `model_id` fields; oMLX/Ollama probes enforce loopback-only URLs with zero auth headers and 256 KiB cap. | Any test or report carrying prompt text, email, or token. |
| R-02 | Postgres `usage_limit_snapshots` grows unbounded. | Snapshots append only on `used_percent` change or >=5m elapsed per `(provider_id, window_id)` and prune rows older than 30 days. | Unbounded snapshot insertion or missing 30-day pruning. |
| R-03 | Polling glitches trigger false refueling or resume signals. | 3-reading `regressionGuard` in `daemon/internal/runner/usage_codexbar.go` holds downward drops >5 points until 3 consecutive readings unless `resets_at` advances or `plan` changes. | Single transient drop overwriting live reserve or firing resume. |
| R-04 | Provider dispatch pause stays stuck after refueling. | `provider_pauses` defaults to `auto_resume_at_reset = true` and clears automatically when `resets_at <= now()`, with explicit one-click Resume. | Expired pause row remaining active after reset. |
| R-05 | Desktop tray or SwiftBar fails to authenticate or crashes when offline. | `GET /control-room/summary` is read-only in `CLI_ROUTES`; both tray and SwiftBar send loopback-only `cli.token` (SwiftBar via `curl -K -` stdin) and fail closed to Offline. | Unhandled rejection or token exposed in process argv. |

## Selected mode

- **Mode:** Standard
- Basis: additive telemetry, UI rack overhaul, desktop tray companion, and read-only localhost probes. Reversible by revert. No protected trust surface is modified.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

As in [basis](basis.md#exit-criteria).

## Source-lineage note

Local engineering evidence under the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
