# Trace: readme-shots-commit keeps pictures it did not make

| Need | Code | Test |
| --- | --- | --- |
| Hand-made pictures survive a bot run | `.github/workflows/readme-shots-commit.yml` | next PR that touches `readme-shots.yml` |
| The guards are unchanged | same file, diff shows only the removed line and the comment | workflow checks in CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The bot adds and replaces pictures and never deletes one, so a hand-made picture survives any run.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
