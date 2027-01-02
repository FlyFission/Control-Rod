# Basis for verified planning handoffs

**Change slug:** `verified-planning-resume`
**Owner:** Ben Huffer
**Date:** 2026-12-30
**Status:** Draft for owner review.

## Mission / need

A later planner used whatever earlier outputs were still in storage, even when the request or plan had changed. A shorter workflow could assign the last stage twice.

## Proposal

Record a digest and predecessor run IDs on the existing workflow event. Verify them and the output receipts before each handoff, including retries. Keep existing authorization, reconciliation, and human approval rules.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Continue the orchestration work | "I love it. Please continue" | 2026-12-30, Control Rod chat | Continue implementation and test it in a draft. | Merge, deployment and approval changes. |
| D2 | Require verified predecessors for planning | none: authoring agent's choice, open to the owner | 2026-12-30, Control Rod chat | Reuse existing retry and event mechanisms. | New automatic retries and general workflow replay. |

## Out of scope

Author or checker retries, upstream integrations, scheduling, new privileges, migrations and daemon changes.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Only a verified sequence of successful planning steps supplies notes. A changed or incomplete chain stops before dispatch. Two retry clicks create one replacement for the failed step. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
