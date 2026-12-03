# Ship: Remove Ollama, keep oMLX

Release decision: **pending**. The owner signed the trust-surface files (Signature below); merging is the owner's decision.

- Rollback: revert the merge. No data or migration.
- Monitoring after merge: Setup lists no Ollama seat; the Control Room "On-site generator" names oMLX only and still shows an oMLX node when oMLX runs on 127.0.0.1:8000.
- Limits: tested in a Linux cloud container, not on macOS, and not against a real oMLX server. The Control Room was not checked in a real browser.

## Signature

| Field | Entry |
|---|---|
| Decision | **Approved.** The owner's yes counts as sign-off for the trust-surface changes in pull request #285 as it stood when asked. |
| Trust-surface files | `daemon/internal/runner/` (`adapter.go`, deleted `adapter_ollama.go`, `runtime.go`, `daemon.go`, `local_inference.go`, `check.go`, `usage.go` and tests) and `spec/` (`api.tsp`, generated `openapi.json`) |
| Question | "Should I count your yes as sign-off for the trust-surface changes in PR #285 as it stands now: `daemon/internal/runner/` (removing the Ollama adapter, the Ollama probe and the Ollama egress defaults) and `spec/` (dropping `ollama` from the local engine list, plus the regenerated `openapi.json`)?" |
| Answer | "yes" |
| When and where | 2026-12-02 20:41 America/New_York (2026-12-03 01:41 UTC), Ben Huffer's chat with the agent. |
| Head when asked | `90cc3cda04ea`. Later commits: README screenshots from the readme-shots workflow, this signature record, a merge of `main` (#286), and fixes to one web test and one API comment. None changes a trust-surface file: `git diff origin/main...HEAD -- daemon spec` is byte-identical before and after the merge. Any other change to a trust-surface file re-opens the question. |
| Recorded by | The authoring agent (Claude), from the owner's own words once given. No signature or initials are typed for Ben Huffer. |
## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

No code path detects, lists, seats, probes or launches Ollama. The oMLX local inference probe still works. Daemon, API and web typecheck and tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
