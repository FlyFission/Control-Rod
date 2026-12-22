# Basis: Clear the security alerts in the build tools

**Change slug:** `build-tool-alerts`
**Owner:** Ben Huffer
**Date:** 2026-12-21
**Status:** Approved by the owner, 2026-12-21.

## Mission / need

29 Dependabot alerts were open before launch, 22 of them high, all in build tools.

## Proposal

Overrides in `pnpm-workspace.yaml` raise `tar`, `css-what`, `minimatch` and `semver`. TypeSpec goes from 1.18.0 to 1.19.0, because 1.18.0 cannot load `tar` 8.

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Build the updates recommended by the launch review. | "Yes, do all your recommended updates" | 2026-12-21, in the authoring session | Includes clearing the alerts. | The merge, asked separately (see ship.md). |

## Out of scope

`plist` 3.1.0, which electron-builder pins exactly.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The packages behind the 29 open alerts resolve to fixed versions, the generated contracts do not change, and the website and every desktop installer build.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
