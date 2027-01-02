# Trace: Chats are grouped by project on the server

| Need | Code | Test |
| --- | --- | --- |
| File once, own organization and own request | `services/api/src/chat/routes.ts`, `services/api/src/db/migrations/036-chat-place.ts` | `services/api/test/chat-place.test.ts`, `services/api/test/migration-preservation.ts` |
| Same groups on every computer | `apps/web/src/features/chat/threads.ts`, `apps/web/src/features/chat/history.ts` | `apps/web/src/features/chat/history.test.tsx`, `apps/web/e2e/thread-history.spec.ts` |
| Contract | `spec/chat.tsp` and regenerated files | spec drift check in CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A chat filed on one computer is grouped the same way in a browser that has never seen it, and chats filed before this change are handed over once (`services/api/test/chat-place.test.ts`, `apps/web/src/features/chat/history.test.tsx`, `apps/web/e2e/thread-history.spec.ts`). Existing tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
