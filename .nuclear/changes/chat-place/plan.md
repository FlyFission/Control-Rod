# Plan: Chats are grouped by project on the server

1. Migration 036 and the spec for a chat's place.
2. API: file once, list with places.
3. Web: one shared history read that learns places and hands over old ones.
4. Ask the sole maintainer for a recorded yes naming the pull request and `spec/`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A chat filed on one computer is grouped the same way in a browser that has never seen it, and chats filed before this change are handed over once (`services/api/test/chat-place.test.ts`, `apps/web/src/features/chat/history.test.tsx`, `apps/web/e2e/thread-history.spec.ts`). Existing tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
