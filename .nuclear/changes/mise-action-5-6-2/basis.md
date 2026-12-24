# Basis: Bump jdx/mise-action from 5.6.1 to 5.6.2

**Change slug:** `mise-action-5-6-2`
**Owner:** Ben Huffer
**Date:** 2026-12-23
**Status:** Authored 2026-12-24; the sign-off is pending (see ship.md).

## Mission / need

Dependabot's #552 bumped mise-action to 5.6.2 but conflicted with the merged #547 (5.6.1), so this PR replaces it, as #547 replaced #522. The workflows are a trust surface (`/.github/`), so it needs a record and the owner's yes.

## Proposal

Move all 17 uses across 6 workflows (autonomy, ci, desktop-installers, pages, platforms, readme-shots) from the 5.6.1 SHA to the SHA of the `v5.6.2` tag (`409a78585f16b1cb5a75497118d8054c35839b01`, checked against the tag with the GitHub API). Nothing else changes: no trigger, permission or step is touched.

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Take on #552: replace the conflicting Dependabot PR with a by-hand bump that carries the change record. | "take on #552 and triage the new dependabot PRs" | 2026-12-22, in the authoring session | Includes replacing #552 and asking for the owner's yes on the result. | The merge, asked separately (see ship.md). |

## Out of scope

Any other change to the workflows.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that runs mise-action uses the 5.6.2 release, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
