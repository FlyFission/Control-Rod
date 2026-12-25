# Ship: Ignore TypeScript 7 and Mermaid 13 in Dependabot until the toolchain and the offline-assets rule catch up

Release decision: **pending the owner's recorded yes**; merge on green CI after it.

- Rollback: revert the merge. No data. Dependabot would propose the two bumps again on its next run.
- Monitoring: the next weekly Dependabot run on the npm entry: no TypeScript 7 or Mermaid 13 PR, and other npm bumps still arrive.
- Limits: Not tested: Dependabot reading the rules, which only shows on its next run.

## Signature

Pending. The agent fills this table from the owner's own answer; it never signs for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 575 to main once CI is green: `.github/dependabot.yml` |
| Question | Not asked yet. The agent asks it after the record is pushed, naming this PR and `.github/dependabot.yml`. |
| Answer | Pending |
| Given | Pending |
| Head when asked | Pending |
| Later changes | This record only (`.nuclear/` is not a trust surface) |
| Limit | Covers PR 575 as it stood when asked; merged only on green CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Dependabot's next weekly npm run proposes neither a TypeScript 7 bump nor a Mermaid 13 bump.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
