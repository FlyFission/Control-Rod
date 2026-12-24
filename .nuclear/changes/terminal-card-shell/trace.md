# Trace: The terminal room opens a card's shell

| Need | Code | Test |
| --- | --- | --- |
| Room opens a card shell with the CLI token | services/api/src/auth.ts CLI_ROUTES, app.ts room-socket | card-terminal-routes.test.ts "lets the terminal room open a card's shell..." |
| Cookie alone refused on the room socket; CLI refused on the browser socket | app.ts | card-terminal-routes.test.ts |
| One view types at a time, the other is told | card-terminals.ts inputFrom/resizeFrom, terminal-socket.ts | card-terminal-routes.test.ts "types from one view at a time..."; terminal-socket.test.ts |
| `t` joins, refusal is said, leaving lets go | daemon/internal/tui/session_remote.go, model.go, runner.go | session_remote_test.go |


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

In bare `controlrod`, `t` on a picked card opens that card's own shell (the one the app shows) inside the room's frame, and Ctrl+] goes back to the room. Only the command line's token, and only for the person who set Control Rod up, opens the room's socket; a cookie alone is refused there, and the browser socket is unchanged. One view types at a time: the last to type sets the size, and the other view is told where typing went. Leaving the room lets go of the shell without ending it. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
