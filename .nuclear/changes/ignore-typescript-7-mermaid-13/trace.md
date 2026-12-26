# Trace: Ignore TypeScript 7 and Mermaid 13 in Dependabot until the toolchain and the offline-assets rule catch up

| Need | Code | Test |
| --- | --- | --- |
| Dependabot skips TypeScript 7 and Mermaid 13 | `.github/dependabot.yml` | YAML parse; next weekly Dependabot run |
| The rules are dropped when unblocked | comments beside the rules | review at the TypeScript 7 toolchain move and the offline-assets decision |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Dependabot's next weekly npm run proposes neither a TypeScript 7 bump nor a Mermaid 13 bump.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
