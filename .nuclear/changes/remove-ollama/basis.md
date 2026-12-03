# Basis: Remove Ollama, keep oMLX

**Change slug:** `remove-ollama`
**Owner:** Ben Huffer
**Date:** 2026-12-03
**Status:** Built, for owner review.

## Mission / need

The owner moved the local model from Ollama to oMLX, but Control Rod still listed "Local model (Ollama)" as an agent seat and probed Ollama beside oMLX in the Control Room. The Ollama seat was a registered daemon adapter (`adapter_ollama.go`) that ran `ollama run`, held off until confined, so it never ran work. oMLX is used only by the read-only local inference probe.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Ollama goes | "Also, it says our local model is Ollama, but I thought we got rid of all the Ollama stuff and went to OMLX." | 2026-12-03, Claude project thread "Remove leftover Ollama references" | The owner no longer uses Ollama for the local model and expects the product not to offer it. | Whether oMLX becomes a runnable seat |
| D2 | Remove Ollama, keep oMLX monitoring | "Remove Ollama, keep oMLX" | 2026-12-03, a decision card in the same thread | Remove the Ollama seat, its daemon adapter, its local inference probe and its labels; keep the oMLX probe as it is. | Trust-surface sign-off (recorded in [ship](ship.md)); an oMLX seat that runs work |
| D3 | Keep provider-neutral guards that name Ollama | none: authoring agent's choice, open to the owner | 2026-12-03, Claude project thread "Remove leftover Ollama references" | Attestation still refuses `OLLAMA_HOST` and an Ollama `base_url`, `AgentEnv` still drops Ollama variables, and the CodexBar usage provider `ollama` (Ollama cloud usage) stays in the usage contract. These guard against a Codex config routed to Ollama, or report cloud usage; none offers Ollama as a local model. | Removing those guards |

## Proposal

1. Daemon: delete `adapter_ollama.go` and `RuntimeOllama`; drop the Ollama probe and `CONTROLROD_OLLAMA_URL` from `local_inference.go`; drop the `127.0.0.1:11434` defaults from the author egress allowlist when no sandbox policy is given.
2. Spec: `LocalInferenceNode.engine` loses `ollama`; regenerate with `pnpm spec`.
3. API: `ollama` leaves `SEATABLE` and the local engines; `admitsLocalOllama` (unused) goes; `admitsDecidingChecker` keeps its fail-closed rule without an Ollama branch.
4. Web: the "Local model (Ollama)" seat, the "Ollama Local" ecosystem, the Ollama mark and Ollama labels in the Control Room go.
5. Docs and site: README, daemon, status, SwiftBar notes, the landing page and the README diagram stop naming Ollama as a seat or local engine.

## Out of scope

Historical change records, plans and research notes keep their wording. No oMLX seat is added. The unrelated stages-editor navigation work.
## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

No code path detects, lists, seats, probes or launches Ollama. The oMLX local inference probe still works. Daemon, API and web typecheck and tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
