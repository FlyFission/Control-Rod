# Plan: Remove Ollama, keep oMLX

1. Daemon removal and tests; `gofmt`, `go vet`, `go test ./...`.
2. Spec change; regenerate with `pnpm spec`.
3. API and web removal and tests; typecheck both; API tests with `tools/test-api.mjs`, web vitest.
4. Docs, site, and the README diagram regenerated with `docs/research/second-checker/build.py`.
5. Open a pull request; ask the owner to sign the trust-surface files.
## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

No code path detects, lists, seats, probes or launches Ollama. The oMLX local inference probe still works. Daemon, API and web typecheck and tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
