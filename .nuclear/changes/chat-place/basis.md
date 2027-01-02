# Basis: Chats are grouped by project on the server

**Change slug:** `chat-place`
**Owner:** Ben Huffer
**Date:** 2027-01-01
**Status:** In progress.

## Mission / need

Pull request 652 groups chats by project, and links a side chat to the request it came from, in the browser's own storage. Another browser or computer shows the same chats ungrouped.

## Proposal

1. `chat_threads.place` keeps the mode, project and originating request of each chat. IDs only.
2. `PUT /chat/threads/{id}/place` files a chat once. The project must be in the person's organization and the request in one of their own chats. `GET /chat/threads` returns each place.
3. The browser files a chat as it opens it, takes the server's word over its own copy, and hands over chats it filed before this change.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
| --- | --- | --- | --- | --- | --- |
| D1 | Keep the screens of 652 and move the grouping to the server. | "Yes, start both tracks" | 2027-01-01, project thread at 23:51 UTC | The plan that option started moves grouping from the browser to the server. | Moving a filed chat to another project. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A chat filed on one computer is grouped the same way in a browser that has never seen it, and chats filed before this change are handed over once (`services/api/test/chat-place.test.ts`, `apps/web/src/features/chat/history.test.tsx`, `apps/web/e2e/thread-history.spec.ts`). Existing tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
