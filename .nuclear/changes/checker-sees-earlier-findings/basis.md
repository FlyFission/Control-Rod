# Basis: The checker sees what the last check found

**Change slug:** `checker-sees-earlier-findings`
**Owner:** Ben Huffer
**Date:** 2026-12-23
**Status:** Built, for owner review.

## Mission / need

Each check starts from nothing. The author fixes what the last check found, and the next check can miss whether it was fixed, or raise something new each time, until the three rounds are used up.

The idea comes from symphony and open-code-review (both Apache-2.0); ideas only, no code taken.

## Proposal

1. The check of a later round gets `inputs/previous-findings.json` and a short section in its brief: check the whole work as new first, then say for each earlier finding whether it is still there or was never a real defect. A fixed one is left out.
2. The author's RESPONSE.md is named as a claim, not evidence. Replaced by [go-public](../go-public/basis.md): the checker no longer gets RESPONSE.md at all.
3. The software checker writes down the failing case for each blocking finding and tries to disprove it before reporting it.
4. ADR 0024 decision 2 ("stays blind") gets a dated amendment saying this.

## Out of scope

The rounds, the verdict rules, who may check, and the checker's file format are unchanged.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

From round 2 on, a check's brief lists the last failed check's findings as fenced data, after asking for a fresh check of the whole work. A first check, and any prepared run, gets the brief it gets today.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
