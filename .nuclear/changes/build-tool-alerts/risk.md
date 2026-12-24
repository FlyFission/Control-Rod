# Risk: Clear the security alerts in the build tools

- Newer majors of `tar`, `css-what` and `minimatch` go under parents that ask for older ones, so packaging could break. Mitigation: CI builds every installer and proves the .deb on stock Ubuntu.
- A new contract compiler could change the contracts. Mitigation: the generated files are compared and do not change.

## Selected mode

- **Mode:** Standard
- Basis: build tools only, reversible by revert, but it edits `spec/package.json` under a trust surface.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The packages behind the 29 open alerts resolve to fixed versions, the generated contracts do not change, and the website and every desktop installer build.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
