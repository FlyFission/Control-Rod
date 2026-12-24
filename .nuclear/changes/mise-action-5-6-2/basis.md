# Basis: Bump jdx/mise-action from 5.6.1 to 5.6.2

**Change slug:** `mise-action-5-6-2`
**Owner:** Ben Huffer
**Date:** 2026-12-24
**Status:** Authored 2026-12-24; the owner's sign-off is pending (see ship.md).

## Mission / need

Dependabot's #552 bumps `jdx/mise-action` to 5.6.2. It started from 5.5.0 and conflicted once #547 moved main to 5.6.1. By its release notes, 5.6.2 is a security release: it checks a restored cache before trusting the `mise` binary in it, limits and checks downloads more strictly, and masks exported values before they can reach a log. The files are a trust surface (`/.github/`), so the change needs a record and the owner's yes.

## Proposal

Move 17 uses of `jdx/mise-action` in 6 workflows from the 5.6.1 SHA to the 5.6.2 SHA (`409a78585f16b1cb5a75497118d8054c35839b01`, the one Dependabot proposed). The agent did not check the SHA against the `v5.6.2` tag (see verification.md).

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Keep #552 and move it on to main's pins, instead of closing it. | none: authoring agent's choice, open to the owner | 2026-12-24, in the authoring session | The release fixes security faults, so the bump is still useful after #547. | The merge, asked separately (see ship.md). |

## Out of scope

Changing the pinned `mise` release itself (`version: 2026.12.0`), or adding that pin to the `web-e2e` job, which has none on main either.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that installs tools runs the 5.6.2 release of the action, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
