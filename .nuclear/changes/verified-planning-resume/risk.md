# Risks of resuming planning

- R-01. Old notes reach a changed request. Bind text, lane, attachments, revision, planning stages, agent assignments, sources and skill inputs.
- R-02. A missing or replaced file goes unnoticed. Require a contiguous series of successful runs, recorded manifests, matching receipts and matching bytes.
- R-03. Repeated clicks redo work. Exercise concurrent calls to the existing retry endpoint and check the run history.
- R-04. A pre-upgrade handoff lacks proof. Finish in-flight planning before upgrading. Otherwise start a new request where proof is absent.

## Selected mode

- **Mode:** Standard
- Existing API claim transaction and event data. No change to signing or release authority.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Only a verified sequence of successful planning steps supplies notes. A changed or incomplete chain stops before dispatch. Two retry clicks create one replacement for the failed step. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
