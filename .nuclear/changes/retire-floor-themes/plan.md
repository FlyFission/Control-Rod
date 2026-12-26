# Plan: Retire the floor themes

1. Point `pages/Floor.tsx` at the plain floor only, then delete every module and asset no live entry point reaches.
2. Move the catalogue the office worlds need to `tools/`, trim the tools to what the office worlds use, and confirm both generators reproduce committed files.
3. Remove `theme.select` and `themes` from the API and spec, regenerate the spec outputs and the command inventory.
4. Record the owner's yes, run web, API and tools tests and the release build.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The floor screen shows only the plain floor; `apps/web/public/floor-themes/`, the themed floor code and the `theme.select` command are gone; the office worlds under Advanced still build and pass `tools/build_office_worlds.py --check`; web, API and tools tests and the release build stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
