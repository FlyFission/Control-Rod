# Basis: Bump jdx/mise-action from 5.5.0 to 5.6.1

**Change slug:** `mise-action-5-6-1`
**Owner:** Ben Huffer
**Date:** 2026-12-23
**Status:** Approved by the owner, 2026-12-23.

## Mission / need

Dependabot's #522 bumped `jdx/mise-action` but conflicted with main and did not respond to `@dependabot rebase`.

## Proposal

Move 17 uses of `jdx/mise-action` in 6 workflows from the 5.5.0 SHA to the SHA of the `v5.6.1` tag (`ea69a564b0fc6275e517b0f8e00bb1c5cb3cbedd`, checked against the tag with the GitHub API).

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Do the dependabot.yml ignore PR for me to sign, and handle #522 the same way. | "handle #522 the same way" | 2026-12-22, in the authoring session | Includes replacing #522 with a by-hand bump PR for the owner to sign. | The merge, asked separately (see ship.md). |

## Out of scope

Changing the pinned `mise` release itself (`version: 2026.12.0`).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that installs tools runs the 5.6.1 release of the action, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
