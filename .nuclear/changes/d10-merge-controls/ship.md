# Ship for D-10 merge controls

## Release decision

Hold. Acceptance pending.

D-10 records prior direction only. No protected path changes or maintainer signature. No settings applied. Independent review of the exact record and settings remains outstanding. Require green CI and resolved review threads before merge.

## Verification after application

Read back repository flags, all rulesets, effective main rules and classic protection. Confirm exactly the twelve app-bound checks with strict updates off, squash only across bases, active default selector, empty bypass list, deletion and force push protection, required pull requests and thread resolution, zero approvals and no Code Owner review requirement. Compare every other parameter unchanged. Inspect current open heads, including stacks and bots. Confirm a failing required check blocks main and passing checks satisfy the CI requirement without overriding other gates.

## Rollback and monitoring

Save each readback. Reverse only successful changes in reverse order after comparing live state with those readbacks. Stop on concurrent edits. Restore both repository flags to true if changed. Restore the saved writable ruleset fields without the appended rule if added. Repeat all reads, confirm all three methods and no required checks, then inspect open work again.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Independent review of this revision and the settings, green CI, resolved threads and verified live results as specified in [ship](ship.md).

## Source-lineage note

Local configuration record under [collaboration rules](../../../docs/collaboration.md). [Workflow source map](https://github.com/FlyFission/nuclear-grade-context-engineering/blob/8122269a5b55e5694c8f998ad17955e7ce45798a/docs/00-standards-foundation/source-map.md).
