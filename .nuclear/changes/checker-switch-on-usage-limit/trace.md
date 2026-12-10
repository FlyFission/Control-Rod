# Trace: A check whose chosen checker is used up goes to another vendor's agent

| Need | Code | Test |
| --- | --- | --- |
| Spent chosen checker switches to another vendor, recorded | services/api/src/work.ts claim (checkerSwitch), spec CheckerSwitch, work.ts checkerSwitchOf | runs.test.ts "hands a check whose chosen checker is spent to another vendor's agent" |
| Never to the author's own agent | work.ts pickChecker with author excluded | runs.test.ts "never switches a spent checker to the author's own agent" |
| Old hold unchanged with no other agent | work.ts usage-limit hold | runs.test.ts "holds a blind check for a spent independent agent" |
| Card says it | apps/web BoardReviewDrawer.tsx | card-outcome.test.tsx "a check another agent took over" |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When the chosen checker's whole-subscription usage limit is used up, a queued pre-check goes to a ready agent that is not used up and is not the author's runtime, recorded as a run.checker-switched event (from, to, reason, until) and shown on the card through PackageView.checker_switch. With no such agent it waits for the reset as before. A check that already failed still needs its signed override. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
