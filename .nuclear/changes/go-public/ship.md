# Ship: Get the repo and first run ready for new people

Release decision: **approved by the owner, 2026-12-23**, merge on green CI.

- Rollback: revert the merge. No data.
- Monitoring: the first later-round checks after merge, and `controlrod doctor` on the next packaged release.
- Limits: not tested: a real agent as checker without the notes, and `doctor` inside a newly built installer. The macOS sandbox rule was checked by its text here; the macOS job in CI runs it.

## Signature

Recorded by the authoring agent, not signed for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 558 to main once CI is green, with the checkout Git link change added |
| Question | "Approve PR 558 plus the sandbox fix? scripts/{cr,lib/doctor,test/controlrod-cli.test,test/doctor-run.test,test/doctor.test}.mjs, daemon/internal/runner/{adapter_codex,checkout,checkout_git_link_test,grok_bridge,grok_fence_linux,tests_baseline,tests_baseline_test,worktree_patch}.go" (decision card, project thread) |
| Answer | Ben Huffer chose "Yes, add the fix, merge on green" |
| Given | 2026-12-23T22:10:49Z (UTC) |
| Head when asked | `180dddc4`, with the added change held as a patch at that time |
| Later changes | The added change as asked, review fixes within the named files and `services/api/`, and this record |
| Limit | Covers PR 558 and the files named in the question; merged only on green CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The public pages match what the code does, `controlrod doctor` is right on a packaged install, and no checker input holds the author's notes about its own work.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
