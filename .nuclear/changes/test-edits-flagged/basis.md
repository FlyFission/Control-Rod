# Basis: Say when a change also edits its tests

**Change slug:** `test-edits-flagged`
**Owner:** Ben Huffer
**Date:** 2026-12-23
**Status:** Built, for owner review.

## Mission / need

Control Rod runs the project's tests after the author finishes and shows the result. An author can also change the test script, delete a test or skip one, and the card then reads "Tests passed" with no hint of it.

The idea comes from claudexor (MIT); ideas only, no code taken.

## Proposal

1. Read the author's patch for three things: another `test` script in the top package.json or changed pytest settings; a test file deleted or renamed away; an added line that skips tests or runs only some.
2. Tell the checker which files, and to fail an edit the ask does not need.
3. Add one `info` finding, and a few words on the card's tests line.

## Out of scope

Holding the card, asking the person, and running the old test command as well.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When the author's patch changes the test command, removes a test file or switches tests off, the checker's brief and the card say so. The verdict never changes from this alone, and a change that only adds tests says nothing.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
