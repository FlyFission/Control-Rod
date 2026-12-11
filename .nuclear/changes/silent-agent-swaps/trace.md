# Trace: Say every agent swap on the card

| Need | Code | Test |
| --- | --- | --- |
| A fallback author is recorded and shown | work.ts claim (authorSwitch), authorSwitchOf, spec AuthorSwitch | runs.test.ts "records and shows the swap when the chosen author cannot run", "never records a swap when the chosen author ran" |
| A fallback author never takes the chosen checker's seat | work.ts pickRuntime (keepFree) | runs.test.ts "never moves the author onto the chosen checker's seat while another agent can write it" |
| A held check names the chosen checker, the real reason, one fix | seat-swaps.ts independentCheckHold | seat-swaps.test.ts; runs.test.ts "holds a check with the chosen checker's name and real reason", "picks only runtimes the daemon found ready" |
| A checker swap for an unavailable checker is shown | work.ts checkerSwitch (unavailable), checkerSwitchOf | runs.test.ts same test, second half |
| The card says it | apps/web seatSwap.ts, cardFacts.ts, Card.tsx, BoardReviewDrawer.tsx | seatSwap.test.ts, card-outcome.test.tsx |
| card add never makes a silent repo-less card | scripts/lib/cards.mjs addCardHere, scripts/cr.mjs | cards.test.mjs (three new tests) |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When the chosen author cannot run, the card is written by the next ready agent that is not the chosen checker (while another can write it), recorded as run.author-switched (from, to, why) and shown on the card through PackageView.author_switch. When the chosen checker cannot run and another independent agent checks, run.checker-switched records it with reason "unavailable" and why, and the card says so. A check that cannot go to any independent agent holds with the chosen checker named, the real reason and one fix. `controlrod card add` inside a repository sends the card to that repository; a card that ends up with no repo says so with the fix. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
