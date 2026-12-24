# Trace: Bump actions/upload-pages-artifact from 5.0.0 to 5.0.1

| Need | Code | Test |
| --- | --- | --- |
| Same SHA pin, newer release | `.github/workflows/pages.yml` | CI on this PR, next Pages deploy |
| SHA is the tag's commit | `184611a9` | `gh api repos/actions/upload-pages-artifact/git/ref/tags/v5.0.1` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The Pages workflow runs the 5.0.1 release of the action, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
