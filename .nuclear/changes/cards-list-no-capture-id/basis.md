# Basis: `controlrod cards` lists a capture that is not planned yet without a C-id (#470)

**Change slug:** `cards-list-no-capture-id`
**Owner:** Ben Huffer
**Date:** 2026-12-23
**Status:** Authored 2026-12-23; the sign-off was recorded 2026-12-24 (see ship.md).

## Mission / need

`controlrod cards` listed a capture still waiting for intake under its own `C-<id>`. Once planned, the same card came back under its package id, so reading the list twice showed one card as two (#470). Control Rod's own card for #470 fixed it on a Mac (card PR #536); #541 lands that fix with three others.

## Proposal

In `scripts/lib/cards.mjs`, `listCards` prints "(gets its id once planned)" in the id column for a capture instead of `C-<id>`, with a comment and an updated doc line. `scripts/test/cards.test.mjs` is updated to match (9 added lines, 5 removed across both files). This is the only part of PR 541 under `/scripts/`; the other three fixes are in `apps/web` and `services/api/src`, which are not trust surfaces.

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Go ahead on #541: record the change and ask for the owner's sign-off. | "Yes, go ahead on #541." | 2026-12-22, in the authoring session | Covers adding this record and asking; the merge is asked separately (see ship.md). | The merge, asked separately (see ship.md). |

## Out of scope

The other three fixes in PR 541 (#401, #400, #392 web part), which touch no trust surface, and any change to how `controlrod cards` decides a card's column.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A not-yet-planned capture reads "(gets its id once planned)" in `controlrod cards`, and the id appears once planning gives it one.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
