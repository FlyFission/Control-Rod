# Verification: Say when a change also edits its tests

- E-01: API tests pass, including a round trip where the test script became `true` and the pass stayed a pass with the note.
- E-02: web tests for the tests line pass.
- Not tested: a real author's patch.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When the author's patch changes the test command, removes a test file or switches tests off, the checker's brief and the card say so. The verdict never changes from this alone, and a change that only adds tests says nothing.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
