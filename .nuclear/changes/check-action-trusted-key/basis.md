# Basis: the check Action checks the seal key

**Change slug:** `check-action-trusted-key`
**Related risk record:** `risk.md`
**Owner:** Ben Huffer
**Date:** 2026-12-11
**Decision this basis supports:** whether the check Action reports a proof as verified only against a key the workflow trusts.

## Mission / need

A security review on 2026-12-11 (project thread "Audit Control Rod's security") found, and a second reviewer confirmed from the code and the repository's own verifier test, that the check Action reported `proof-verified=true` for a bundle sealed with any key the bundle carries.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Change the protected Action file | "Yes, change action.yml" | 2026-12-11, 13:29:41 UTC, project thread "Audit Control Rod's security": the option he chose on the card "Let me change the protected check Action file to fix its proof result?", which read: I edit packages/check-action/action.yml: a new trusted-key input, and proof-verified says true only when the bundle's seal key is one you trust. Merging still asks you. | Build the change and add it to the open pull request. | Merging: that needs his yes on a card naming the pull request. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

TK-01 is implemented and tested, and the check Action tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
