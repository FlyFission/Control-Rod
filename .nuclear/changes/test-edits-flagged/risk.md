# Risk: Say when a change also edits its tests

- R-01: noise. Only the three edits count; moved lines, added tests, docs and ordinary code that calls `.skip(` are left out, each with a test.
- R-02: a false sense of safety. An author can weaken a test in ways this does not see, such as loosening an assertion. The checker's own rule on that stays.
- R-03: text in the patch steering the checker. Only file names are carried, and they are quoted.
- Trust surfaces: none by path. It adds to what the checker is told, so it is recorded here.

## Selected mode

- **Mode:** Standard
- Basis: bounded change under existing policy checks, reversible by revert.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When the author's patch changes the test command, removes a test file or switches tests off, the checker's brief and the card say so. The verdict never changes from this alone, and a change that only adds tests says nothing.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
