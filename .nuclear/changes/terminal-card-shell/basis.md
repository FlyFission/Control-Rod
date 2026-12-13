# Basis: The terminal room opens a card's shell

Plan steps 11 and 12 of the terminal control-room plan (owner's "Execute all", 2026-12-12; "We need to work all these things to completion", 2026-12-13). A card's shell lives on the server (services/api/src/card-terminals.ts) and today only the app can open it, so the terminal room has to send people to the browser for it. The room already runs shells and agents in its own frame (PR 492). This change lets the room join the same card shell, through its own socket, with the command line's sign-in. An independent Codex read of the plan (2026-12-12) asked that the two views be honest about who types and who sizes the window, and that attaching to an agent's own run be scoped separately, since a card's terminal is the person's shell, not an agent run.


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

In bare `controlrod`, `t` on a picked card opens that card's own shell (the one the app shows) inside the room's frame, and Ctrl+] goes back to the room. Only the command line's token, and only for the person who set Control Rod up, opens the room's socket; a cookie alone is refused there, and the browser socket is unchanged. One view types at a time: the last to type sets the size, and the other view is told where typing went. Leaving the room lets go of the shell without ending it. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
