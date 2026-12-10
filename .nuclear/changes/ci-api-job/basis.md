# Basis: CI runs the API tests in their own job

**Change slug:** `ci-api-job`
**Related risk record:** `risk.md`
**Owner:** Ben Huffer
**Date:** 2026-12-10
**Decision this basis supports:** whether the sole maintainer's yes for pull request #404 (merged as `4d946e9a`) is on record. This packet was written after the merge.

## Mission / need

The `typescript` CI job was the slowest on every pull request (6 min 50 s on main run 48465417312, per the pull request). `pnpm -r run test` runs packages in dependency levels, so the API suite (about 160 s) started only after the web suite had finished. Pull request #404 moves the API suite, with the PostgreSQL 17 client tools it needs, into a new `api` job that runs at the same time as `typescript`.

## Scope

In scope: `.github/workflows/ci.yml` as changed by #404 (19 lines added, 6 removed). Out of scope: any other workflow, and whether the `api` job should be a required check (the repository has no branch protection on `main`, so no required-check list needs updating).

## Fixed inputs

The new job uses the same action pins as the other jobs (`actions/checkout` and `jdx/mise-action`, by full commit SHA), the same install step, and the same PostgreSQL 17 setup and environment variables the suite used before.

## Assumptions and invalidation triggers

| Assumption | Basis | Invalidation trigger |
|---|---|---|
| Moving the API suite to its own runner drops no test from CI. | `typescript` runs `pnpm -r --filter '!@control-rod/api' run test`; `api` runs `pnpm --filter @control-rod/api run test`; together they cover every package (E-02). | A package that the filter excludes and no other job runs. |
| The new job needs no setup the `typescript` job did before it. | The `api` job passed on the pull request head with only install and the PostgreSQL step (E-01). | An API test that depends on the contracts regeneration step. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

Pull request #404 changed only `.github/workflows/ci.yml`, every CI job was green on its head `14caa1c8`, the owner's yes is recorded in the Signature table, and the API suite still runs on every pull request.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
