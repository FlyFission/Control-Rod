# Ship: The terminal control room reads true and opens a coding session

Release decision: **merge on green, after the Mac run and Codex check (owner's yes, 2026-12-12).**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge PR 483 with its trust surfaces `services/api/src/auth.ts`, `scripts/cr.mjs` and `daemon/cmd/controlrod/governance_cmd_test.go` | "Merge PR 483 once green and checked on your Mac, including its three protected files?" (option text: "PR 483 merges after the Mac run and Codex check, with services/api/src/auth.ts, scripts/cr.mjs and daemon/cmd/controlrod/governance_cmd_test.go.") | "Yes, merge PR 483 on green" | 2026-12-12 03:48 UTC | Owner's decision card in the project thread (tapped in the app) | Recorded by the agent |

- Rollback: revert; the CLI token loses the six reads and the view goes back to the card list.
- Monitoring: the owner's next `controlrod` after `controlrod update`.


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Bare `controlrod` signed in with the CLI token shows live work by title (no finished cards, no fake 0s, PENDING, CLEAR or WITHDRAWN): the CLI token may read /office/figures, /scrams, /usage, /usage/limits and /governance/matrix and /governance/oversight (GET only). A missing reading shows a dash or UNKNOWN. The prompt line is always visible; `c` opens the project's coding agent in the repo and `s` opens the shell, each marked by a banner and window title, and the control room comes back when it exits. A `controlrod` typed inside them says so instead of nesting. Approve, Return and SCRAM open the card in the app instead of claiming an action. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
