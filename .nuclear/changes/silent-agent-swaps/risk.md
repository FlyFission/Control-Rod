# Risk: Say every agent swap on the card

- **Independence (ADR 0023/0024).** Checker selection rules are unchanged: pickChecker still refuses the author's runtime and the kernel still judges independence by vendor family. The only selection change is on the author side: a fallback author avoids the chosen checker's family when another agent can write, which keeps the checker free.
- **Shopping for a pass.** No new switch is added for checks; the existing switch to another independent agent is now recorded and shown. preCheckClaimGate still requires a signed override after a fail.
- **Visibility.** Every swap is an event on the run and one line on the card.
- **CLI.** `card add` inside a repository now uses the same /prompt route as `controlrod "<task>"`; with --project it behaves as before and adds a note when the card has no repo.
- **Trust surface:** spec/ (additive), scripts/ (the CLI), checker and author selection in work.ts. Owner's yes recorded in ship.md before merge.

## Selected mode

- **Mode:** Standard
- Basis: additive fields and events; revert restores the old picks and wording.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When the chosen author cannot run, the card is written by the next ready agent that is not the chosen checker (while another can write it), recorded as run.author-switched (from, to, why) and shown on the card through PackageView.author_switch. When the chosen checker cannot run and another independent agent checks, run.checker-switched records it with reason "unavailable" and why, and the card says so. A check that cannot go to any independent agent holds with the chosen checker named, the real reason and one fix. `controlrod card add` inside a repository sends the card to that repository; a card that ends up with no repo says so with the fix. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
