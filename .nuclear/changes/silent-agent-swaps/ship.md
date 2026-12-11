# Ship: Say every agent swap on the card

Release decision: **waiting for the owner's yes.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge this PR once CI is green (sole-maintainer sign-off; spec/ and scripts/ trust surfaces) | Pending | Pending | Pending | Pending | Recorded by the agent; not the maintainer's signature or initials |

- Rollback: revert; swaps go back to silent and the hold line to "install Codex".
- Monitoring: the next card whose chosen agent cannot run shows the swap line.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When the chosen author cannot run, the card is written by the next ready agent that is not the chosen checker (while another can write it), recorded as run.author-switched (from, to, why) and shown on the card through PackageView.author_switch. When the chosen checker cannot run and another independent agent checks, run.checker-switched records it with reason "unavailable" and why, and the card says so. A check that cannot go to any independent agent holds with the chosen checker named, the real reason and one fix. `controlrod card add` inside a repository sends the card to that repository; a card that ends up with no repo says so with the fix. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
