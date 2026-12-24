# Basis: Bump actions/upload-pages-artifact from 5.0.0 to 5.0.1

**Change slug:** `upload-pages-artifact-5-0-1`
**Owner:** Ben Huffer
**Date:** 2026-12-23
**Status:** Authored 2026-12-23; the sign-off was recorded 2026-12-24 (see ship.md).

## Mission / need

Dependabot's #551 bumped `actions/upload-pages-artifact` in the Pages workflow. The file is a trust surface (`/.github/`), so it needs a record and the owner's yes; this PR replaces #551, as #547 replaced #522.

## Proposal

Move the one use in `.github/workflows/pages.yml` from the 5.0.0 SHA to the SHA of the `v5.0.1` tag (`184611a949513b20f61dfa428290541c8711cfdf`, checked against the tag with the GitHub API; the same SHA Dependabot proposed).

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Do the #551 record for me to sign. | "do the #551 record for me to sign" | 2026-12-22, in the authoring session | Includes replacing #551 with a by-hand bump PR for the owner to sign. | The merge, asked separately (see ship.md). |

## Out of scope

Any other change to the Pages workflow.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The Pages workflow runs the 5.0.1 release of the action, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
