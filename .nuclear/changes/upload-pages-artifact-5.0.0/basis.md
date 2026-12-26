# Basis: upload-pages-artifact v5.0.0 pin bump

**Change slug:** `upload-pages-artifact-5.0.0`
**Related risk record:** `risk.md`
**Owner:** Ben Huffer
**Date:** 2026-12-10
**Decision this basis supports:** whether pull request #408 (Dependabot) is merged.

## Mission / need

Dependabot proposes moving the `actions/upload-pages-artifact` pin in `.github/workflows/pages.yml` from v4.0.0 (`7b1f4a764d45c48632c6b24a0339c27f5614fb0b`) to v5.0.0 (`fc324d3547104276b827a68afc52ff2a11cc49c9`). Upstream v5.0.0 updates the `upload-artifact` it uses to v7 and adds an `include-hidden-files` input. The deploy step is bumped separately in #407, which the owner asked to merge first.

## Scope

In scope: the one `uses:` line in `.github/workflows/pages.yml` and this packet. Out of scope: any other workflow change.

## Fixed inputs

The action stays pinned by full commit SHA, with the version in a comment, as every other action in the workflows is.

## Assumptions and invalidation triggers

| Assumption | Basis | Invalidation trigger |
|---|---|---|
| `fc324d35` is the upstream v5.0.0 release commit. | `gh api repos/actions/upload-pages-artifact/git/ref/tags/v5.0.0` resolved to `fc324d3547104276b827a68afc52ff2a11cc49c9` on 2026-12-10. | The tag moving or resolving to a different commit. |
| The `pages` workflow still works with the new version. | Not shown before merge: CI does not run `pages.yml` (it runs on pushes to `main` that touch the site or `pages.yml`, on a published release, or by hand). | A failed `pages` run on `main` after the merge. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

The `actions/upload-pages-artifact` pin is v5.0.0 in `pages.yml`, CI is green on the pull request's head, the owner's yes is recorded in the Signature table, and nothing else in `.github/` changes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
