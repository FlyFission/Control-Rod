# Ship: Interactive workflow block flow editor & swim-lane packs

**Change slug:** `workflow-flow-editor`
**Branch:** `feat/workflow-flow-editor`
Release decision: **ready for merge once CI is green.**

## Summary

- Unified `@xyflow/react` drag-and-drop swim-lane workflow editor extending PR #173 (`Control / Setup > Workflow`), supporting card (`?package=<id>`) and project scopes.
- Declarative versioned workflow spec (`WorkflowSpecV1`, `schema_version: "1.0.0"`) persisted via migration `029-workflow-specs.ts` and executed directly by the dispatcher (`services/api/src/work.ts`).
- Full keyboard accessibility, responsive vertical layout for 390px phone screens, ADR 0024 blind-checker & no-fallback enforcement, swim-lane fork/diff/3-way-merge/rollback, Nuclear pack guarantees, and `run.workflow` skill-version logging.
- Rollback: revert the merge commit and run `WORKFLOW_SPECS_DOWN_SQL`.
- Monitoring after merge: verify `/workflows/spec` saves and loads cleanly per project and card, card `run.workflow` events record `skill_versions` digests accurately, and Nuclear pack failures block runs prior to execution.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- All unit, integration, and round-trip tests pass for web and API.
- Editor round-trips losslessly to the declarative versioned spec.
- Dispatcher executes the saved spec, enforces blind-checker independence & Nuclear guarantees, and logs skill versions on the card.
- Visual bar passes desktop (1440px) and phone (390px) with ISA-101 control room styling.
- Independent blind review check is clean.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
