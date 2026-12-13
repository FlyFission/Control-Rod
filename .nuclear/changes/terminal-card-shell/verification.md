# Verification: The terminal room opens a card's shell

- E-01: go vet (linux, darwin, windows) and go test -race for internal/tui and cmd/controlrod; vitest card-terminal-routes, cli-token, card-terminals, terminal-socket; tsc; CI.
- E-02: Mac run against a throwaway instance: `t` on a card opens its shell in the frame, typing in the app takes the size back with a note, Ctrl+] to the room, quitting leaves the shell running in the app.
- E-03: Codex read-only review, up to two rounds.


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

In bare `controlrod`, `t` on a picked card opens that card's own shell (the one the app shows) inside the room's frame, and Ctrl+] goes back to the room. Only the command line's token, and only for the person who set Control Rod up, opens the room's socket; a cookie alone is refused there, and the browser socket is unchanged. One view types at a time: the last to type sets the size, and the other view is told where typing went. Leaving the room lets go of the shell without ending it. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
