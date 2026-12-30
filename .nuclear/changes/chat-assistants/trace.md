# Trace: Chat assistants

| Claim | Implementation | Evidence |
|---|---|---|
| CA-01 Seats answer on the owner's own sign-in, owner only | services/api/src/chat/seats.ts, claude.ts, codex.ts, gemini.ts, routes.ts | chat-seats.test.ts, chat-vendors.test.ts, live run |
| CA-02 Tools stay off and metered use is refused | claude.ts, codex.ts, gemini.ts, cli.ts | chat-vendors.test.ts, live run |
| CA-03 Council and Deep research keep each answer's author and show a failed seat | panel.ts | chat-seats.test.ts, chat-council.spec.ts |
| CA-04 Stop ends every program | cli.ts, routes.ts | chat-vendors.test.ts, live run |
| CA-05 The destination is shown before sending | apps/web/src/features/chat, daemon/internal/tui | conversation.test.tsx, chat_council_test.go |
| CA-06 Wire agreement | spec/chat.tsp, regenerated with pnpm spec | node --test spec/chat.test.mjs |
| CA-07 Attachments go only to the named seats, stay with the conversation and are readable by their owner alone | services/api/src/chat/files.ts, apps/web/src/features/chat/attach.ts, office.ts | chat-seats.test.ts, chat-vendors.test.ts, chat-files.spec.ts |
| CA-08 No assistant answers from part of what was attached without saying so: a seat's own limit is checked before sending, and pages whose drawings do not go are named | gemini.ts, routes.ts, desk.ts, attach.ts, seats.ts | chat-seats.test.ts, chat-vendors.test.ts, chat-desk.test.ts, chat-files.spec.ts |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The owner gets answers from the assistants they already pay for, alone, as a council and as deep research. A teammate reaching a cloud seat, a seat that uses a file, command or connector, a metered key, a run that survives Stop, or a question that starts work blocks release.

## Source-lineage note

Local engineering evidence under the repository workflow. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
