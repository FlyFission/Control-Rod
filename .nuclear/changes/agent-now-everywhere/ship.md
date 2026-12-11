# Ship: Every place that names the chosen agent tells the same truth

Release decision: **approved by the owner; merge on green.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge PR #448 once CI is green (sole-maintainer sign-off; spec/ trust surface) | Decision card: "Merge PR 448 so the board names the agent really checking?" | "Yes, merge PR 448 on green" (tapped option) | 2026-12-10 23:41 America/New_York (2026-12-11 04:41 UTC) | Ben's tap on that card in the project thread | Recorded by the agent; not the maintainer's signature or initials |

- Rollback: revert; the notes disappear and screens name only the chosen agent.
- Monitoring: the next used-up checker shows the note on the board.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

GET /usage/limits lists agents whose whole limit is used up now (used_up, the claim's own rule). The prompt bar, the new-project pickers and the Drafting and Agent-check column pickers say, beside a chosen agent that is used up or not ready, what happens to new work. The card's agent icons and the drawer's custody list say "in place of" the chosen agent after a swap. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
