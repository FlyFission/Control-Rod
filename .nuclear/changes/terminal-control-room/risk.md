# Risk: The terminal control room reads true and opens a coding session

- **CLI token reach.** Six read-only GETs join CLI_ROUTES in services/api/src/auth.ts: office figures, SCRAM state, usage, usage limits, governance matrix and oversight. No write route is added; cli-token.test.ts holds the list.
- **Shell and agent safety.** The shell and the coding agent start only on the signed-in person's key press, in their own terminal, as their own process; no agent types into them. Terminal mode is restored from a saved `stty -g`.
- **False actions.** Approve, Return and SCRAM no longer claim to be done from the terminal; they open the card in the app, where the signed actions live.
- **Nesting refusal.** scripts/cr.mjs returns early only when CONTROLROD_SESSION is set, which only the session's own children carry.
- **Trust surface:** services/api/src/auth.ts and scripts/cr.mjs. Owner's yes recorded in ship.md.

## Selected mode

- **Mode:** Standard
- Basis: read-only route list and a terminal view; revert restores the earlier view.


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Bare `controlrod` signed in with the CLI token shows live work by title (no finished cards, no fake 0s, PENDING, CLEAR or WITHDRAWN): the CLI token may read /office/figures, /scrams, /usage, /usage/limits and /governance/matrix and /governance/oversight (GET only). A missing reading shows a dash or UNKNOWN. The prompt line is always visible; `c` opens the project's coding agent in the repo and `s` opens the shell, each marked by a banner and window title, and the control room comes back when it exits. A `controlrod` typed inside them says so instead of nesting. Approve, Return and SCRAM open the card in the app instead of claiming an action. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
