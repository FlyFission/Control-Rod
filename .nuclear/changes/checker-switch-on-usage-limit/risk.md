# Risk: A check whose chosen checker is used up goes to another vendor's agent

- **Shopping for a pass (ADR 0023/0024).** The switch happens only for a used-up limit, before the check runs. A check that already failed on this deliverable still needs its signed override (preCheckClaimGate), so a switch can never follow a fail. Other failures (sign-in, crash, timeout) do not switch.
- **Independence.** The new checker is never the author's runtime (pickChecker with the author excluded); with no other ready agent the run waits for the reset, as before.
- **Model choice.** The person's checker model belonged to the spent agent; the new agent uses its own registered default checker model, through the same registry filter.
- **Visibility.** Recorded as run.checker-switched; the card says it in one line.
- **Trust surface:** spec/ (additive PackageView.checker_switch), checker selection, docs/adr/0024. Owner's yes recorded in ship.md.

## Selected mode

- **Mode:** Standard
- Basis: additive field and event; revert restores waiting.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When the chosen checker's whole-subscription usage limit is used up, a queued pre-check goes to a ready agent that is not used up and is not the author's runtime, recorded as a run.checker-switched event (from, to, reason, until) and shown on the card through PackageView.checker_switch. With no such agent it waits for the reset as before. A check that already failed still needs its signed override. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
