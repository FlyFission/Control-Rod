# Trace: Remove Ollama, keep oMLX

| Need | Code | Test |
| --- | --- | --- |
| No Ollama runtime in the daemon | `adapter.go`, `runtime.go`, deleted `adapter_ollama.go` | `adapter_test.go` (registry order, awaiting confinement), `families_test.go`, `agent_version_test.go` |
| Local inference probes oMLX only | `local_inference.go` | `local_inference_test.go` |
| No Ollama default hosts in egress | `daemon.go` authorEgressHosts | `daemon_egress_test.go` |
| Contract has no Ollama engine | `spec/api.tsp`, generated `openapi.json`, `schema.d.ts` | `usage-limits.test.ts` |
| No Ollama seat in setup or lanes | `setup.ts`, `disclosure.ts`, `run-attestation.ts` | `wave2-assurance.test.ts`, `subscriptions.test.ts`, `run-attestation.test.ts` |
| No Ollama in the web app | `agents.ts`, `runtimes.ts`, `agentMarks.ts`, `LocalInferenceModule.tsx`, `ControlRoom.tsx` | `setup.test.tsx`, `councilFlow.test.ts`, `newwork.test.tsx`, `subscriptions.test.tsx` |
## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

No code path detects, lists, seats, probes or launches Ollama. The oMLX local inference probe still works. Daemon, API and web typecheck and tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
