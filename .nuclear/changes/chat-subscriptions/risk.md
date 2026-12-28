# Risk: Subscription Chat

High. Provider disclosure and consumption of a subscription are irreversible. A stale client, borrowed session, redirected stream or duplicate request can spend quota or leak data. Require an authorized owner, named recipients, pinned endpoints, no tools and deduplication. Existing provider-side spend settings remain an operator responsibility. Never send sensitive material.

## Selected mode

- **Mode:** Standard
- Basis: explicit disclosure of public material and subscription quota exposure.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Refuse unapproved destinations. Preserve independent answers, stop and replay. Require separate protected review and signed-in checks before release.

## Source-lineage note

Local engineering evidence under the repository workflow. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
