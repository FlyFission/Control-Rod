# Ship: Clear the security alerts in the build tools

Release decision: **approved by the owner, 2026-12-21**, on green CI.

- Rollback: revert the merge. No data.
- Monitoring: the release build of every installer.
- Limits: `plist` stays at 3.1.0.

## Signature

Recorded by the authoring agent, not signed for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 532: `spec/` (`spec/package.json` only) |
| Question | "Do you approve #531 changing `scripts/` and `daemon/internal/runner/`, and #532 changing `spec/` (only the compiler version in `spec/package.json`), and do you want me to merge all five pull requests into `main`?" (Claude Code session) |
| Answer | Ben Huffer: "sounds good. execute" |
| Given | 2026-12-21, shortly before 22:14 EST |
| Head when asked | `1cadfcf9` |
| Later changes | This record only |
| Limit | Covers PR 532; merged only on green CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The packages behind the 29 open alerts resolve to fixed versions, the generated contracts do not change, and the website and every desktop installer build.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
