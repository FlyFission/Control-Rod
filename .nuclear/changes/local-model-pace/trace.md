# Trace: time for local models to work

| Requirement | Change | Tests and checks | Disposition |
|---|---|---|---|
| LP-01 OpenCode's successful edits are progress. | `editTools` | `TestOpencodeEditsCountAsProgress` | implemented and tested |
| LP-02 Setup time is not the agent's. | `AgentStarts` | `TestSetupTimeIsNotTheAgents` | implemented and tested |
| LP-03 A local model gets longer to read. | `localStall` | `TestLocalModelsGetLongerToReadAndKeepTheOtherLimits` | implemented and tested |
| LP-04 A committed plugin catalog alone does not stop OpenCode. | `catalogOnlyAgentsFolder` | `TestOpencodeTakesACheckoutWithOnlyAPluginCatalog` | implemented and tested |
| LP-05 Every edit reported as made is in the file. | `filesM` | `TestOpencodeEditsSentTogetherAllLand` | implemented and tested |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). What this follows: [local-model-seat](../local-model-seat/ship.md), [checkout-authors](../checkout-authors/ship.md).

## Exit criteria

OpenCode's edits count as progress and all land, setup time is not charged to the agent, a local model gets longer to read before its first edit, and OpenCode starts in a repository whose `.agents` folder holds only a committed plugin catalog. The owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
