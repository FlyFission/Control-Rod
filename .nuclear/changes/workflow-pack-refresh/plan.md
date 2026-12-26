# Plan: Refresh the workflow packs and add an on-demand refresh command

1. Read the upstream changes to the skills our stages ship.
2. Extend the sync script and its test; fix the add-on failure.
3. Run the command; adjust the intake card; re-measure budgets.
4. README, change record, repository checks, API and web workflow tests.
5. Open a draft pull request; ask the owner to sign the `scripts/` change.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Superpowers, Pocock and Agent Skills sit at their authors' newest commits and pass `--check`; every stage skill resolves; one command refreshes the packs on request, with a dry run; the pack, API and web tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
