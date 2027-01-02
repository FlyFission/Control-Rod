# Release of verified planning handoffs

Release decision pending owner review. No merge or rollout authorized here.

- Before rollout, let active multi-step planning finish. Old successes without a checkpoint cannot supply verified notes.
- Monitoring covers failed intake runs for checkpoint messages. Restore the original workflow to retry a changed plan. Start fresh if proof is missing or files are damaged.
- For rollback, revert the change. The prior API ignores extra workflow event fields and restores its earlier, less strict handoff behavior.
- Limits include fixture runners, no live subscription calls and no desktop upgrade rehearsal. Verification covers recorded inputs, not the correctness of an agent's reasoning.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Only a verified sequence of successful planning steps supplies notes. A changed or incomplete chain stops before dispatch. Two retry clicks create one replacement for the failed step. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
