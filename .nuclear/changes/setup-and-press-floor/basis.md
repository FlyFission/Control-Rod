# Basis: package setup and the press floor

**Change slug:** `setup-and-press-floor`
**Related risk record:** `risk.md`
**Owner:** Ben Huffer
**Date:** 2026-12-11
**Decision this basis supports:** whether host-side package setup and unsigned decisions are narrowed as below.

## Mission / need

A security review on 2026-12-11 (project thread "Audit Control Rod's security") found, and a second reviewer confirmed with a working proof against real npm, go and cargo, that a no-network author run could send workspace data out through the next round's host-side setup. It also confirmed that with passkeys off a press decided Safety and Material work without the attested hardware key the docs require (`docs/getting-started.md`, `docs/threat-model.md`).

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Fix both issues in protected code | "Yes, fix both" | 2026-12-11, project thread "Audit Control Rod's security": the option he chose on the card "Fix the two remaining approval and sandbox issues in protected code?", which read: I edit the runner (protected) so package setup only runs on unchanged manifests, and refuse Safety/Nuclear accepts without a hardware key when passkeys are off. | Build the two fixes as described and open a pull request. | Merging: that needs his yes on a card naming the pull request and `daemon/internal/runner/`. Nuclear-grade mode work that is not Safety or Material grade keeps its current rule. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

SP-01 and SP-02 are implemented and tested, the runner suite and the whole API suite pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
