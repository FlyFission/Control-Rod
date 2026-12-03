# Risk: Remove Ollama, keep oMLX

- R-01: a stored seat or run still names `ollama`. Setup filters seats to `SEATABLE` on read, so a stored Ollama seat disappears; a run whose provider is `ollama` maps to no runtime and fails at once without a workspace, as any unknown provider does.
- R-02: an older daemon reports an `ollama` local inference node. The API's cleaner drops a node whose engine is not in the closed set, as it already does for an unknown engine.
- R-03: a checker naming `ollama` gains trust. It cannot: `countedProvider` counts only claude, codex, agy and grok, `distinctFamily` fails closed on an unknown runtime, and lanes admit no unknown runtime (tests in `wave2-assurance.test.ts`, `pr-receipt.test.ts`, `kernel-boundary.test.ts`).
- R-04: the egress allowlist without a sandbox policy no longer carries `127.0.0.1:11434` and `localhost:11434`. This only narrows egress; no remaining runtime used those hosts.
- Trust surface: `daemon/internal/runner/` and `spec/` (CODEOWNERS). Sign-off in [ship](ship.md).

## Selected mode

- **Mode:** Standard
- Basis: removal of a runtime that never ran; reversible by revert, no migration.
## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

No code path detects, lists, seats, probes or launches Ollama. The oMLX local inference probe still works. Daemon, API and web typecheck and tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
