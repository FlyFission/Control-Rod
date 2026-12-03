# Ship: Remove Ollama, keep oMLX

Release decision: **pending**. Merging is the owner's decision.

- Rollback: revert the merge. No data or migration.
- Monitoring after merge: Setup lists no Ollama seat; the Control Room "On-site generator" names oMLX only and still shows an oMLX node when oMLX runs on 127.0.0.1:8000.
- Limits: tested in a Linux cloud container, not on macOS, and not against a real oMLX server. The Control Room was not checked in a real browser.

## Signature

| Field | Entry |
|---|---|
| Decision | pending |
| Trust-surface files | `daemon/internal/runner/` (`adapter.go`, deleted `adapter_ollama.go`, `runtime.go`, `daemon.go`, `local_inference.go`, `check.go`, `usage.go` and tests) and `spec/` (`api.tsp`, generated `openapi.json`) |
| Question | pending |
| Answer | pending |
| When and where | pending |
| Head when asked | pending |
| Recorded by | The authoring agent (Claude), from the owner's own words once given. No signature or initials are typed for Ben Huffer. |
## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

No code path detects, lists, seats, probes or launches Ollama. The oMLX local inference probe still works. Daemon, API and web typecheck and tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
