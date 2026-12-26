# Plan: Clear the security alerts in the build tools

1. Raise the versions and rebuild the lockfile.
2. Rebuild the contracts and compare.
3. Build the website, and the installers in CI.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The packages behind the 29 open alerts resolve to fixed versions, the generated contracts do not change, and the website and every desktop installer build.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
