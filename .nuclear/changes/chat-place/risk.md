# Risk: Chats are grouped by project on the server

- R-01: A chat is linked to another person's request. Mitigated: the request must belong to the same person, tested with two people.
- R-02: Two browsers filed the same chat differently before this change. The first to hand it over wins and both then show the same place.
- R-03: The original request was deleted. The chat keeps its project and loses only the link back.
- R-04: The server cannot keep a place. The browser's own copy still groups the chat there.
- Trust surface: `spec/` (additive, no breaking change). Needs the sole maintainer's recorded yes naming the pull request and `spec/`.

## Selected mode

- **Mode:** Standard
- Basis: additive column, route and field; no kernel, policy, sign-in or signing change.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A chat filed on one computer is grouped the same way in a browser that has never seen it, and chats filed before this change are handed over once (`services/api/test/chat-place.test.ts`, `apps/web/src/features/chat/history.test.tsx`, `apps/web/e2e/thread-history.spec.ts`). Existing tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
