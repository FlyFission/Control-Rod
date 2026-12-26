# Plan: Ship agent-skills and Cloudflare security-audit as add-on packs

1. Generator change and its test in `scripts/test/workflow-packs.test.mjs`.
2. Pin and generate both packs from their upstream commits; `--check` and `--lock`.
3. API loader, catalog lanes, saved-spec lanes and run inputs, with unit tests and a brief test against a fixture add-on pack.
4. Re-measure brief budgets (`workflow.ts` is one of their inputs).
5. Notices and docs; repository checks; full API and web suites.
6. Open a pull request; ask the owner to sign the `scripts/` change.
## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Both packs generate from their pins and pass `--check`; the editor offers them as lanes; a run ships the files of each add-on skill its stage names, checked against the manifest; API and web typecheck and tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
