# Basis: mise-action v5.3.0 pin bump

**Change slug:** `mise-action-5.3.0`
**Related risk record:** `risk.md`
**Owner:** Ben Huffer
**Date:** 2026-11-28
**Decision this basis supports:** whether pull request #245 (Dependabot) is merged.

## Mission / need

Dependabot proposes moving the `jdx/mise-action` pin to v5.3.0 (`924e7c58`). The upstream notes add a `mise_env` input that exports `MISE_ENV` to later steps; the workflows here do not use it. On `main` the pin is v5.2.9 (`236a21c3`) in seven lines and still v5.2.7 (`b44d12e7`) in the two `platforms.yml` lines that the v5.2.9 bump left out of scope, so after this change every workflow uses one version. The branch also carries screenshot refreshes in `docs/assets/readme/app/` committed by the readme-shots workflow (four files at first, five after `main` was merged in); the refreshed Inbox shot matches the current `Inbox.tsx` ("Most urgent first."), where the one on `main` shows the older layout.

## Scope

In scope: the six pin lines in `.github/workflows/ci.yml`, two in `.github/workflows/platforms.yml`, one in `.github/workflows/readme-shots.yml`, the screenshots the readme-shots workflow refreshes on this branch, and this packet. Out of scope: any other workflow change.

## Fixed inputs

The action stays pinned by full commit SHA, with the version in a comment, as every other action in the workflows is.

## Assumptions and invalidation triggers

| Assumption | Basis | Invalidation trigger |
|---|---|---|
| `924e7c58` is the upstream v5.3.0 release commit. | `gh api repos/jdx/mise-action/git/ref/tags/v5.3.0` returned commit `924e7c586e33d7d4bae9c14e26c5d22e2beb6e78` on 2026-11-29. | The tag moving or resolving to a different commit. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

The `jdx/mise-action` pin is v5.3.0 in `ci.yml`, `platforms.yml` and `readme-shots.yml`, CI is green on the pull request's head, the owner's yes is recorded in the Signature table, and nothing else in `.github/` changes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
