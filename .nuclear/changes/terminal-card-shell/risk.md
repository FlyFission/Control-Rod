# Risk: The terminal room opens a card's shell

- **CLI token reach.** Three routes join CLI_ROUTES: list the person's terminals, open a card's shell, and the room's socket. Opening a card's shell already requires the terminal owner and the card's own folder checks (unchanged). The CLI token is held only on this computer (CONTROLROD_HOME), the same as every other CLI route.
- **Who may type.** Only the person who set Control Rod up, as the terminal owner, opens the room socket; a browser cookie alone is refused (403). The socket re-checks the token and the owner on the same schedule as the browser socket and closes when either fails. Agents never type into it.
- **Browser socket.** Unchanged: it stays cookie-only.
- **Two views.** One view types at a time, so a window size from one view never reshapes the other mid-typing without a note.
- **Dependency.** github.com/coder/websocket v1.8.14 (ISC), pinned to keep the daemon's go directive at 1.24.
- **Trust surface:** services/api/src/auth.ts. Owner's yes recorded in ship.md.

## Selected mode

- **Mode:** Standard
- Basis: adds a second way into an existing owner-only shell; revert removes it and the app view is unchanged.


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

In bare `controlrod`, `t` on a picked card opens that card's own shell (the one the app shows) inside the room's frame, and Ctrl+] goes back to the room. Only the command line's token, and only for the person who set Control Rod up, opens the room's socket; a cookie alone is refused there, and the browser socket is unchanged. One view types at a time: the last to type sets the size, and the other view is told where typing went. Leaving the room lets go of the shell without ending it. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
