# Plan: A check whose chosen checker is used up goes to another vendor's agent

1. spec: CheckerSwitch model and PackageView.checker_switch (additive; the Job schema and claim protocol are unchanged); regenerate.
2. work.ts claim: after the usual pick, if the picked checker is used up, pick again among ready agents that are not used up and not the author's runtime; append run.checker-switched; the package view reads it for the latest check.
3. Web drawer: one line when the latest check was switched.
4. ADR 0024 decision 6: note the amendment.
5. Tests: runs.test.ts (switch recorded; never to the author's own agent), card-outcome.test.tsx.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When the chosen checker's whole-subscription usage limit is used up, a queued pre-check goes to a ready agent that is not used up and is not the author's runtime, recorded as a run.checker-switched event (from, to, reason, until) and shown on the card through PackageView.checker_switch. With no such agent it waits for the reset as before. A check that already failed still needs its signed override. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
