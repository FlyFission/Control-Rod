# Ship: Chats are grouped by project on the server

Release decision: **waiting for the sole maintainer's recorded yes on `spec/`.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Change `spec/` and merge once CI is green (sole-maintainer sign-off) | pending | pending | pending | pending | pending |

## Rollback and monitoring

- Rollback: revert the web change first. The added column is unused without it, and the browser's own copies still group chats.
- Monitoring: a second browser shows the same project groups.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A chat filed on one computer is grouped the same way in a browser that has never seen it, and chats filed before this change are handed over once (`services/api/test/chat-place.test.ts`, `apps/web/src/features/chat/history.test.tsx`, `apps/web/e2e/thread-history.spec.ts`). Existing tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
