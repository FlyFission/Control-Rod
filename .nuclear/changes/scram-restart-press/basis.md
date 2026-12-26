# Basis: restart after SCRAM on a press while passkeys are deferred

Issue #437, found in the end-to-end QA run of 2026-12-11. On a fresh install with no passkey, SCRAM could be pulled but never restarted: the restart record required a passkey assertion, so the press failed with "ScramRestart.json refused: / must have required property 'assertion'" and new work stayed held.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | While passkeys are deferred, a press by the signed-in owner stands in for the passkey on decisions and administrative commands. | Recorded in change record passkeys-where-they-protect (exit criteria) | 2026-12-02 | `scram.restart` and `scram.review` are administrative commands; the server already took them as a press, and only the record's schema refused. This change makes the record match that decision. | Turning passkeys on or off; what a SCRAM stops; the restart's blockers (unknown outcomes, unreviewed quarantine). |

## Scope

In scope: `spec/workbench.tsp` (`ScramRestart.assertion` and `QuarantineReview.assertion` optional) and its generated output, `services/api/src/scram.ts`, one API test, this record.

Out of scope: the passkeys-on path, which is unchanged: `runAdmin` still refuses both commands without a passkey when `CONTROLROD_PASSKEYS=on`.

## Assumptions and invalidation triggers

- The assumptions of passkeys-where-they-protect hold: no agent run can reach the owner's session or the terminal token. If that changes, this record is reopened with it.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 and FR-02 are met: while passkeys are deferred, the signed-in owner restarts after SCRAM, and reviews quarantined runs, with a press recorded as unsigned; with passkeys on, both still need a passkey; the suites listed in verification pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
