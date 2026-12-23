# Plan: readme-shots-commit keeps pictures it did not make

1. Delete the `rm -f` line and update the header comment.
1a. Copy with `cp --remove-destination` and refuse a symlinked picture folder, so the branch's symlinks are never written through.
2. Check the workflow still parses and passes the repository's workflow checks.
3. Merge on green CI and the owner's recorded yes.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The bot adds and replaces pictures and never deletes one, so a hand-made picture survives any run.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
