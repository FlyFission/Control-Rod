# Plan: The terminal control room reads true and opens a coding session

1. services/api/src/auth.ts: six read-only GETs added to CLI_ROUTES; test lists them.
2. daemon/internal/tui: honest instruments (dash/UNKNOWN for missing readings, no finished cards, work by title), always-visible prompt line, `c` Code here (CONTROLROD_AGENT, then the project's author agent, then the first installed), marked shell/agent (banner + window title), approve/return/SCRAM open the app, no-color and Ctrl+Z key fixes.
3. scripts/cr.mjs: `controlrod` inside a session says so instead of nesting.


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Bare `controlrod` signed in with the CLI token shows live work by title (no finished cards, no fake 0s, PENDING, CLEAR or WITHDRAWN): the CLI token may read /office/figures, /scrams, /usage, /usage/limits and /governance/matrix and /governance/oversight (GET only). A missing reading shows a dash or UNKNOWN. The prompt line is always visible; `c` opens the project's coding agent in the repo and `s` opens the shell, each marked by a banner and window title, and the control room comes back when it exits. A `controlrod` typed inside them says so instead of nesting. Approve, Return and SCRAM open the card in the app instead of claiming an action. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
