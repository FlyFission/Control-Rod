# Ship: Chat assistants

Protected surface: `spec/` (chat contract and generated bindings). Roll back with `{"seats": {"chatgpt": false, "claude": false, "gemini": false}}` in `chat.json`, which returns Chat to the local model, or by reverting the change. Stored turns gain optional fields only, so no migration is needed.

Release decision: pending.

Monitoring: watch for refusals that name an unexpected tool after a maker updates its program. Keep prompt text out of diagnostics.

## Signature

| Decision | Question or request | Maintainer's words | When and where | Recorded by |
|---|---|---|---|---|
| Build direction | None. The maintainer's own request. | I want to have it talk to ChatGPT or Claude or Gemini. | Maintainer chat with Claude, 2026-12-28 (America/New_York). | Claude, agent transcription |

This entry sets the direction. It grants no merge and no approval of the protected files.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The owner gets answers from the assistants they already pay for, alone, as a council and as deep research. A teammate reaching a cloud seat, a seat that uses a file, command or connector, a metered key, a run that survives Stop, or a question that starts work blocks release.

## Source-lineage note

Local engineering evidence under the repository workflow. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
