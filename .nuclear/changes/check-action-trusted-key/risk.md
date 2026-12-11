# Risk: the check Action checks the seal key

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | The check Action set `proof-verified=true` for an inclusion proof whose seal checked only against the key the bundle itself carries. Anyone can make such a bundle with a key of their own, so a workflow that gated on `true` accepted a made-up record. | A `trusted-key` input passes each key to the verifier as `--trusted-key`. `true` (and `true-not-head-bound`) now need one; without one, a bundle that holds together is `key-not-checked` (or `key-not-checked-not-head-bound`), and the receipt says the key was not checked. A wrong key fails, as before. | `proof-verified=true` for a bundle not sealed with a key the workflow named. |
| R-02 | A workflow that gated on `true` without giving a key now sees `key-not-checked`. | Accepted: that gate was what let a made-up bundle through. The step still fails only on `false`, as before. The README says how to get the key. | A report of a workflow that cannot get the key. |

## Selected mode

- **Mode:** Standard
- Basis: touches `packages/check-action/action.yml` (a trust surface); reversible by revert; no spec or wire change.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

TK-01 is implemented and tested, and the check Action tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
