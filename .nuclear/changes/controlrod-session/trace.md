# Trace: `controlrod` on its own opens a session in this terminal

| Need | Code | Test |
| --- | --- | --- |
| Bare command opens the session in a terminal, help elsewhere | scripts/cr.mjs sessionCommand + dispatch | controlrod-cli.test.mjs "bare controlrod opens the session in a terminal" |
| Shell here, terminal mode restored | daemon/internal/tui/shell_unix.go runShell | pty check in verification E-02 |
| Signed-out copy says how to sign in | daemon/internal/tui/client.go, render.go | tui_test.go TestSignedOutSaysHowToSignIn |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Typed on its own in a terminal, `controlrod` starts Control Rod if it is not running and opens the session (`controlrod tui`) in that terminal; piped or in CI it prints the help as before. In the session, `s` opens the person's own shell in the repo and gives the terminal back, mode restored, when it exits; `o` opens the app; a copy nobody has signed into says how to sign in. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
