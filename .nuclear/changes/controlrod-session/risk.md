# Risk: `controlrod` on its own opens a session in this terminal

- **Shell safety.** The shell is the person's own $SHELL, opened only by their key press in their own terminal; no agent types into it. Same rule as the card terminal.
- **Terminal left broken.** Raw mode for the shell is undone from a saved `stty -g`, also when the shell fails to start (Codex finding, fixed and checked in a pty).
- **Scripts that ran bare `controlrod`.** Piped, non-terminal or CI runs still print the help.
- **Trust surface:** scripts/ (launcher) and daemon/cmd/controlrod/ (tui command). Owner's yes recorded in ship.md.

## Selected mode

- **Mode:** Standard
- Basis: launcher dispatch and a terminal view; revert restores the help.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Typed on its own in a terminal, `controlrod` starts Control Rod if it is not running and opens the session (`controlrod tui`) in that terminal; piped or in CI it prints the help as before. In the session, `s` opens the person's own shell in the repo and gives the terminal back, mode restored, when it exits; `o` opens the app; a copy nobody has signed into says how to sign in. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
