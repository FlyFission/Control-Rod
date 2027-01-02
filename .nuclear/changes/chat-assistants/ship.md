# Ship: Chat assistants

Protected surface: `spec/` (chat contract and generated bindings).

Rollback: set `{"seats": {"chatgpt": false, "claude": false, "gemini": false}}` in `chat.json`, which returns Chat to the local model, or by reverting the change. Stored turns gain optional fields only. Attachments add the table `chat_files` (migration 034): a version of Control Rod from before it refuses the newer database, so restore the backup made before the update to go back.

Release decision: pending.

Monitoring: watch for refusals that name an unexpected tool after a maker updates its program. Keep prompt text out of diagnostics.

## Signature

| Decision | Question or request | Maintainer's words | When and where | Recorded by |
|---|---|---|---|---|
| Build direction | None. The maintainer's own request. | I want to have it talk to ChatGPT or Claude or Gemini. | Maintainer chat with Claude, 2026-12-28 (America/New_York). | Claude, agent transcription |
| Approved protected spec/ files at ef22daa | Control Rod’s docs/collaboration.md requires your recorded review of protected files. Do you approve the Chat API contract and generated schemas under spec/ in PR #601 at ef22daa? It adds provider selection, web access, Council and research events. This covers those files only and leaves the PR unmerged. https://github.com/FlyFission/Control-Rod/pull/601/files | Yes, approve the spec/ contract and generated schemas in #601 at ef22daa | 2026-12-29 19:34 EST (America/New_York), maintainer chat with Codex, PR #601 review | Codex, agent transcription |

The first entry records build direction only. The second covers only the published contract and generated schemas. The protected diff is unchanged between ef22daa and 33bf01d. Merge and release remain separate decisions.

Attachments extend the contract again (`ChatPicture`, `ChatFile`, `ChatStart.pictures`, `ChatTurn.files`, `ChatSeat.pictures`, `GET /chat/files/{id}`, and longer `ChatSource` text). The maintainer approved that part and its merge with PR #605 at 99c55a79, recorded in `.nuclear/changes/chat-look-into/ship.md`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The owner gets answers from the assistants they already pay for, alone, as a council and as deep research. A teammate reaching a cloud seat, a seat that uses a file, command or connector, a metered key, a run that survives Stop, or a question that starts work blocks release.

## Source-lineage note

Local engineering evidence under the repository workflow. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
