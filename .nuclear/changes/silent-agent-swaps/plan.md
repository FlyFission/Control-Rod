# Plan: Say every agent swap on the card

1. spec: AuthorSwitch model and PackageView.author_switch; CheckerSwitch.reason gains "unavailable" with an optional why, until becomes optional (additive for readers); regenerate.
2. services/api/src/seat-swaps.ts: why a chosen agent could not run (wrote it, turned off, not installed, signed out, needs an update, can't work in a repo, not ready) from the daemon's stored runtime status, and the held-check line with one fix.
3. work.ts claim: the author pick avoids the card's chosen checker while another agent can write it; a fallback author appends run.author-switched; a checker taken by another agent than the chosen one appends run.checker-switched (unavailable); the independence hold uses the new line.
4. Web: one plain line on the card face and in the drawer for each swap.
5. scripts/lib/cards.mjs: `card add` inside a repository without --project goes through /prompt (as `controlrod "<task>"` does); a repo-less card says so with the fix.
6. Tests from each finding first: runs.test.ts, seat-swaps.test.ts, seatSwap.test.ts, cards.test.mjs.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When the chosen author cannot run, the card is written by the next ready agent that is not the chosen checker (while another can write it), recorded as run.author-switched (from, to, why) and shown on the card through PackageView.author_switch. When the chosen checker cannot run and another independent agent checks, run.checker-switched records it with reason "unavailable" and why, and the card says so. A check that cannot go to any independent agent holds with the chosen checker named, the real reason and one fix. `controlrod card add` inside a repository sends the card to that repository; a card that ends up with no repo says so with the fix. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
