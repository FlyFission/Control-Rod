# Ship: Ignore TypeScript 7 and Mermaid 13 in Dependabot until the toolchain and the offline-assets rule catch up

Release decision: **the owner signed off the trust-surface change on 2026-12-25** (see Signature); merge on green CI.

- Rollback: revert the merge. No data. Dependabot would propose the two bumps again on its next run.
- Monitoring: the next weekly Dependabot run on the npm entry: no TypeScript 7 or Mermaid 13 PR, and other npm bumps still arrive.
- Limits: Not tested: Dependabot reading the rules, which only shows on its next run.

## Signature

Recorded by the agent from the owner's own answer. The agent does not sign for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 575 to main once CI is green: `.github/dependabot.yml` |
| Question | "Start the 16 things you sent at 11:18 AM, with sign-off on Control-Rod 575 (.github/dependabot.yml)?" (decision card in the owner's project thread). The message posted with the card said: "Control-Rod 575, at head `bc2537cc`, changes `.github/dependabot.yml`. It stops Dependabot from proposing TypeScript 7 and Mermaid 13, which break the build and a check." The option read: "Merges 10 (3 update live sites), records your yes on 575, resolves the comment on 154, updates the stuck branches, and opens a draft for issue 129." |
| Answer | Ben Huffer chose "Do all 16 and sign off 575" |
| Given | 2026-12-25T16:20:50Z (UTC), on the decision card in the project thread. Recorded by the agent |
| Head when asked | `bc2537ccbc68b603b38a7a505300a9831186ebcb` |
| Later changes | This record only (`.nuclear/` is not a trust surface) |
| Limit | Covers PR 575 as it stood when asked; merged only on green CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Dependabot's next weekly npm run proposes neither a TypeScript 7 bump nor a Mermaid 13 bump.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
