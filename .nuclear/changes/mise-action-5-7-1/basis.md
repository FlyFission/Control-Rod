# Basis: Bump jdx/mise-action from 5.6.2 to 5.7.1

**Change slug:** `mise-action-5-7-1`
**Owner:** Ben Huffer
**Date:** 2026-12-31
**Status:** Approved by the owner, 2027-01-01.

## Mission / need

Dependabot's #644 bumps mise-action from 5.6.2 to 5.7.1. The workflows are a trust surface (`/.github/`), so it needs a record and the owner's yes.

## Proposal

Move all 17 uses across 6 workflows (autonomy, ci, desktop-installers, pages, platforms, readme-shots) from the 5.6.2 SHA to the SHA of the `v5.7.1` tag (`a5ec3d509d64a7ab52a24d42140b1d69468bb72d`, the pin Dependabot resolved for that tag). Nothing else changes: no trigger, permission or step is touched.

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Merge #644 with the other open pull requests once green. | "Yes, merge all 18 when green" | 2027-01-01, on a decision card in the project thread | Covers the six workflow files. | Any other workflow change. |

## Out of scope

Any other change to the workflows.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that runs mise-action uses the 5.7.1 release, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
