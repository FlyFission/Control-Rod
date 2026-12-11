# Verification: one-button agent updates

- `go test ./...` in `daemon/`: pass (Linux, Go 1.24.7).
- `node tools/test-api.mjs` in `services/api/`: 1737 passed; the one failure (refusal codes without a sentence) is fixed, and `test/refusals.test.ts` passes.
- `npx vitest run` in `apps/web/`: pass.
- Codex `daemon_updates`: measured on the real 0.175.0 and 0.177.0 binaries (evidence/codex-daemon-updates.md).
- `pnpm spec` regenerates with no further drift.
- Live run on a real Mac, Ubuntu and WSL install: pending; the first Update press on each is the check.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

OB-01 to OB-09 are implemented and tested; the Go, API and web suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
