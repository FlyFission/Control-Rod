# Release decision

Hold for the protected contract, review and owner verification. The new POST /chat/optimize handler must remain in draft pending the matching browser-only TypeSpec and regenerated bindings. Roll back to #659 and keep existing Chat configuration. No inference traffic is needed for rollback.

Monitoring covers device changes, refusal messages and failed tests without retaining prompts.

## Signature

| Decision | Question or request | Maintainer's words | When and where | Recorded by |
|---|---|---|---|---|

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An owner can complete setup without a terminal. A different user, an unselected or changed peer, or a failed check cannot silently redirect the question. Confirm the protected diff before release.

## Source-lineage note

Control Rod #659 and the repository collaboration rules. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
