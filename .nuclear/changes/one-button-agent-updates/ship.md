# Ship: one-button agent updates

Release decision: **pull request for owner review; no merge is authorized by this record yet.** It changes trust surfaces (`daemon/internal/runner/`, `spec/`, `scripts/generate-runner-schemas.mjs`) and needs the owner's recorded yes.

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |

## Rollback and monitoring

- Rollback: revert the merge. The card returns to copy-and-run; the two `settings` keys are ignored.
- Monitoring: the daemon log says "updating agents the person asked for" and one line per agent result.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

OB-01 to OB-09 are implemented and tested; the Go, API and web suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
