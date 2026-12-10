# Ship: A check whose chosen checker is used up goes to another vendor's agent

Release decision: **approved by the owner; merge on green.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Let another vendor's agent check when the chosen checker's usage runs out (amends ADR 0024 decision 6; spec/ additive) | Decision card: "When the checker's usage runs out, may another vendor check instead?" | "Yes, switch to a free checker" (tapped option) | 2026-12-09 21:52 America/New_York (2026-12-10 02:52 UTC) | Ben's tap on that card in the project thread | Recorded by the agent; not the maintainer's signature or initials |
| Merge PR #403 once CI is green (sole-maintainer sign-off) | Decision card: "Merge PR 403 so a spent checker's work goes to another vendor?" | "Yes, merge PR 403 on green" (tapped option) | 2026-12-09 22:27 America/New_York (2026-12-10 03:27 UTC) | Ben's tap on that card in the project thread | Recorded by the agent; not the maintainer's signature or initials |

- Rollback: revert; checks wait for the chosen checker's reset again.
- Monitoring: the next card whose checker is used up shows the switch line.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When the chosen checker's whole-subscription usage limit is used up, a queued pre-check goes to a ready agent that is not used up and is not the author's runtime, recorded as a run.checker-switched event (from, to, reason, until) and shown on the card through PackageView.checker_switch. With no such agent it waits for the reset as before. A check that already failed still needs its signed override. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
