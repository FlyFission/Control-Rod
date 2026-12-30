# Trace: Look into work from Chat

| Claim | Implementation | Evidence |
|---|---|---|
| LI-01 A look-up only reads, inside the picked repository, at the recorded commit | services/api/src/chat/repo.ts, desk.ts | chat-desk.test.ts |
| LI-02 Files that usually hold secrets, and secrets in recognised forms, do not come back | repo.ts, services/api/src/folder-files.ts, secret-mask.ts | chat-desk.test.ts |
| LI-03 Only the owner, only a listed place, never with web search | services/api/src/chat/routes.ts | chat-desk.test.ts |
| LI-04 The destination, the version and every look-up are shown | apps/web/src/features/chat/Work.tsx, Transcript.tsx, seats.ts | chat-work.spec.ts |
| LI-05 Status is recorded facts, without an assistant | services/api/src/chat/work-status.ts | chat-desk.test.ts, chat-work.spec.ts |
| LI-06 Wire agreement | spec/chat.tsp, regenerated with pnpm spec | node --test spec/chat.test.mjs |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The owner can ask about their work and the repositories they pick, and open the lines behind an answer. A look-up that writes, reads outside the picked repository, returns a file that holds secrets by name, or serves anyone but the owner blocks release.

## Source-lineage note

Local engineering evidence under the repository workflow. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
