# Trace: The terminal control room reads true and opens a coding session

| Need | Code | Test |
| --- | --- | --- |
| CLI token reads the control-room figures | services/api/src/auth.ts CLI_ROUTES | services/api/test/cli-token.test.ts |
| Card-list fallback stays honest | daemon/internal/tui/client.go, render.go | tui_test.go TestCardListOnlyIsHonest |
| Code here and shell marked, come back | daemon/internal/tui/agent.go, runner.go, shell_unix.go | pty check E-02 |
| No nested control room | scripts/cr.mjs sessionCommand | E-03 |


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Bare `controlrod` signed in with the CLI token shows live work by title (no finished cards, no fake 0s, PENDING, CLEAR or WITHDRAWN): the CLI token may read /office/figures, /scrams, /usage, /usage/limits and /governance/matrix and /governance/oversight (GET only). A missing reading shows a dash or UNKNOWN. The prompt line is always visible; `c` opens the project's coding agent in the repo and `s` opens the shell, each marked by a banner and window title, and the control room comes back when it exits. A `controlrod` typed inside them says so instead of nesting. Approve, Return and SCRAM open the card in the app instead of claiming an action. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
