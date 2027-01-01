# Implementation plan

Reuse the inventory, fit estimator, network client and synthetic workload from #659. Package the shared modules with the installed service. Give Setup an owner-only walkthrough, named connection choices, a test, confirmation, a usable destination and a way to forget it. Include a graphical setup path when no server is running. Test locally and submit the integrated change to a separate reviewer. Hold for maintainer review and real hardware trials.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An owner can complete setup without a terminal. A different user, an unselected or changed peer, or a failed check cannot silently redirect the question. Confirm the protected diff before release.

## Source-lineage note

Control Rod #659 and the repository collaboration rules. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
