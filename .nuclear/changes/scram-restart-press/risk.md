# Risk: restart after SCRAM on a press while passkeys are deferred

- **Mode:** Standard
- Execution owner: Claude Code, QA thread of 2026-12-11.
- Decision owner: Ben Huffer. `spec/` is a trust surface.
- Scope: `spec/workbench.tsp` and generated output, `services/api/src/scram.ts`, `services/api/test/scram-passkeys-off.test.ts`, this record.

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | A restart or review is recorded without a passkey while passkeys are on. | Unchanged `runAdmin` gate refuses a Direct command with no signature when passkeys are on; existing `scram.test.ts` runs with passkeys on and still signs. | A record without `assertion` made with `CONTROLROD_PASSKEYS=on`. |
| R-02 | A reader of the records expects every restart to carry an assertion. | The admin.command event already records `signature: none` for a press; the schema now says when the assertion is absent. | A verifier that rejects a pressed restart record. |

## Selected mode

- **Mode:** Standard
- Basis: reversible by revert; no migration; existing records keep their assertions.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 and FR-02 are met: while passkeys are deferred, the signed-in owner restarts after SCRAM, and reviews quarantined runs, with a press recorded as unsigned; with passkeys on, both still need a passkey; the suites listed in verification pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
