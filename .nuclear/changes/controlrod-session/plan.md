# Plan: `controlrod` on its own opens a session in this terminal

1. scripts/cr.mjs: sessionCommand starts Control Rod in the background if needed, opens the app once for first sign-in (setup code present), then runs `tui`. Bare `controlrod` in a terminal runs it.
2. daemon/internal/tui: `s` shell in the repo through a pty, `o` open the app, fit to terminal width and redraw on resize, signed-out notice.
3. daemon/cmd/controlrod/tui_cmd.go: pass the app address.
4. README command table.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Typed on its own in a terminal, `controlrod` starts Control Rod if it is not running and opens the session (`controlrod tui`) in that terminal; piped or in CI it prints the help as before. In the session, `s` opens the person's own shell in the repo and gives the terminal back, mode restored, when it exits; `o` opens the app; a copy nobody has signed into says how to sign in. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
