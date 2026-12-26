# Plan: the check Action checks the seal key

1. Add the `trusted-key` input and pass each key to the offline verifier as `--trusted-key`.
2. Report `key-not-checked` when no key was given, and say so in the receipt.
3. Tests: no key, the right key (with and without a signer), a wrong key; README text.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

TK-01 is implemented and tested, and the check Action tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
