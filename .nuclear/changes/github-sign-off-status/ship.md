# Ship: GitHub sign-off status

- **Shipped.** The API posts `control-rod/sign-off` from a private token file. Success is a passkey acceptance of that exact commit.
- **Not shipped.** The Action is not wired into `.github/workflows/`. That remains a separate yes.

## Release decision

Non-trust. Open a pull request. Do not edit `.github/` in that pull request.

## Rollback

Revert the squash. Statuses already posted on GitHub stay until GitHub expires them. No schema change.

## Monitoring

The API log line `[control-rod] sign-off status:` is a failed post. It does not include the token.

## Signature

No trust-surface yes is recorded. None was asked for a file this change writes. The owner's "Yes, start #131." is recorded in [basis.md](basis.md) and does not name `.github/`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

1. The mocked GitHub endpoint sees each state.
2. `.github/` is unchanged.

## Source-lineage note

Local engineering evidence under the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
