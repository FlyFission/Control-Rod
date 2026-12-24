# Six agent workspaces: small ideas for steadier cards

- Sources and pinned commits: njbrake/agent-of-empires (MIT, ef29a62); johannesjo/parallel-code (MIT, 6339aaa); git-ai-project/git-ai (Apache-2.0, 118f108); openai/symphony (Apache-2.0, be10a1b); the-open-engine/zeroshot (MIT, 7f71773); looptroop-ai/LoopTroop (MIT, 4ce159d).
- Date: 2026-12-23
- Ideas only, from reading each project's public source and docs. Nothing was run, and no code, configuration or wording was copied.

| Idea | Where it came from | In Control Rod |
|---|---|---|
| A page that loses its live stream opens another by itself, with growing waits, and at once when the network or the person comes back | njbrake/agent-of-empires | **Adopted** (2026-12-23): `apps/web/src/lib/live.ts` |
| An alert closes once everything it was about is handled | njbrake/agent-of-empires | **Adopted** (2026-12-23): `apps/web/src/lib/useAttentionSignals.ts` |
| One key opens the next thing waiting on you, from any screen | johannesjo/parallel-code | **Adopted** (2026-12-23): `apps/web/src/lib/nextWaiting.ts` |
| A commit names the model that ran, as the runtime reported it | git-ai-project/git-ai | **Adopted** (2026-12-23): `services/api/src/work-contracts.ts` ranAs |
| The writer says what changed in one sentence, and the control plane says how it was tested | openai/symphony | **Adopted** (2026-12-23): `services/api/src/work-contracts.ts` writerSentence |
| A fix round separates what failed the check from what is optional | the-open-engine/zeroshot | **Adopted** (2026-12-23): `services/api/src/work-contracts.ts` splitFindings |
| A later round sees what every earlier round was sent back for | looptroop-ai/LoopTroop | **Adopted** (2026-12-23): `services/api/src/brief.ts` earlierFindingsSection |
