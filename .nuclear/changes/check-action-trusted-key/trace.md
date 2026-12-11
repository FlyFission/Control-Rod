# Trace: the check Action checks the seal key

| Requirement | Code | Tests | Disposition |
|---|---|---|---|
| TK-01 `proof-verified` is `true` only when the bundle was sealed with a key named in `trusted-key`; without one it is `key-not-checked`; a wrong key is `false`. | Run blind checker step in `packages/check-action/action.yml` | `action.test.mjs` "check-action links inclusion proof to PR revision and rejects proof A when checking revision B" | implemented and tested |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

TK-01 is implemented and tested, and the check Action tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
