# Ship: `controlrod` on its own opens a session in this terminal

Release decision: **approved by the owner; merge on green.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge PR #477 once CI is green; it changes scripts/cr.mjs and daemon/cmd/controlrod/tui_cmd.go (sole-maintainer sign-off) | Decision card: "Merge PR 477 so typing controlrod starts your terminal session?" (option text named both trust-surface files) | "Yes, merge PR 477 on green" (tapped option) | 2026-12-11 20:16 America/New_York (2026-12-12 01:16 UTC) | Ben's tap on that card in the project thread | Recorded by the agent; not the maintainer's signature or initials |
| Merge PR #479 once CI is green; it changes scripts/cr.mjs so the session uses the local API address (sole-maintainer sign-off) | Decision card: "Merge PR 479 so the terminal session works in Codespaces too?" (option text named scripts/cr.mjs) | "Yes, merge PR 479 on green" (tapped option) | 2026-12-11 20:45 America/New_York (2026-12-12 01:45 UTC) | Ben's tap on that card in the project thread | Recorded by the agent; not the maintainer's signature or initials |

- Rollback: revert; bare `controlrod` prints the help again.
- Monitoring: the owner's next `controlrod` after `controlrod update`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Typed on its own in a terminal, `controlrod` starts Control Rod if it is not running and opens the session (`controlrod tui`) in that terminal; piped or in CI it prints the help as before. In the session, `s` opens the person's own shell in the repo and gives the terminal back, mode restored, when it exits; `o` opens the app; a copy nobody has signed into says how to sign in. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
