# Basis: deploy-pages v5.0.1 pin bump

**Change slug:** `deploy-pages-5.0.1`
**Related risk record:** `risk.md`
**Owner:** Ben Huffer
**Date:** 2026-12-10
**Decision this basis supports:** whether pull request #407 (Dependabot) is merged.

## Mission / need

Dependabot proposes moving the `actions/deploy-pages` pin in `.github/workflows/pages.yml` from v4.0.5 (`d6db90164ac5ed86f2b6aed7e0febac5b3c0c03e`) to v5.0.1 (`368f82528645a54fb793d4d04e342629a3f51346`). Upstream v5.0.0 moves the action to Node 24 and v5.0.1 adds backoff and jitter to deployment polling; no input or behavior change affects this workflow.

## Scope

In scope: the one `uses:` line in `.github/workflows/pages.yml` and this packet. Out of scope: any other workflow change.

## Fixed inputs

The action stays pinned by full commit SHA, with the version in a comment, as every other action in the workflows is.

## Assumptions and invalidation triggers

| Assumption | Basis | Invalidation trigger |
|---|---|---|
| `368f8252` is the upstream v5.0.1 release commit. | `gh api repos/actions/deploy-pages/git/ref/tags/v5.0.1` resolved to `368f82528645a54fb793d4d04e342629a3f51346` on 2026-12-10. | The tag moving or resolving to a different commit. |
| The `pages` workflow still works with the new version. | Not shown before merge: CI does not run `pages.yml` (it runs on pushes to `main` that touch the site or `pages.yml`, on a published release, or by hand). | A failed `pages` run on `main` after the merge. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

The `actions/deploy-pages` pin is v5.0.1 in `pages.yml`, CI is green on the pull request's head, the owner's yes is recorded in the Signature table, and nothing else in `.github/` changes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
