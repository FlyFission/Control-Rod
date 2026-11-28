# Trace: GitHub sign-off status

| Claim | Where | Check |
|---|---|---|
| Pending while in work or pre-check | `signOffStatus` | `sign-off-status.test.ts` |
| Success only after a passkey on that commit | `signOffStatus`, `notifySignOff` | the same test |
| Failure on reject or return | `signOffStatus` | the same test |
| A later commit is pending | `signOffStatus`, the checkout-final hook | the same test |
| Token stays out of the body and out of agent extra env | `postSignOffStatus`, `filterExtraEnv` | the same test, `TestExtraEnvDropsProviderProvenance` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

1. Each row above has a test.

## Source-lineage note

Local engineering evidence under the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
