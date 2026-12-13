# Plan: The terminal room opens a card's shell

1. services/api/src/auth.ts: CLI_ROUTES gains GET /terminals, POST /packages/:id/terminal and GET /terminals/:id/room-socket.
2. services/api/src/app.ts: new socket /terminals/:id/room-socket that takes only the command line's token and only for the terminal owner; it closes when that stops being true.
3. services/api/src/card-terminals.ts and terminal-socket.ts: one view types at a time; the last view to type is the driver and its size applies; the other view gets a plain note.
4. daemon/internal/tui: session_remote.go joins the card shell over the socket (github.com/coder/websocket, ISC); `t` on a picked card opens it in the frame; leaving only closes the socket.


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

In bare `controlrod`, `t` on a picked card opens that card's own shell (the one the app shows) inside the room's frame, and Ctrl+] goes back to the room. Only the command line's token, and only for the person who set Control Rod up, opens the room's socket; a cookie alone is refused there, and the browser socket is unchanged. One view types at a time: the last to type sets the size, and the other view is told where typing went. Leaving the room lets go of the shell without ending it. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
