# Trace: Cards start when a denied folder sits beside the checkout

| Need | Code | Test |
| --- | --- | --- |
| A denied folder beside the checkout does not refuse it | `daemon/internal/runner/checkout.go` validateCheckoutHost | `repofolders_test.go` TestRepoFolderProtectedPathBesideTheCheckoutIsAccepted, TestRepoFolderLinkedSkillTargetInTheRootDoesNotRefuseTheCheckout |
| Checkout and Git folders never overlap a protected path | same | TestRepoFolderListedFolderStillHonoursKeepOuts ("denied in checkout", "denied holds checkout"), TestRepoFolderProtectedPathInsideTheGitFoldersIsRefused |
| Daemon home and logins keep the both-ways rule | same | TestDaemonRefusesCheckoutOverProtectedFolders, TestCheckoutRefusedWhenDaemonHomeIsALinkIntoTheRoot, TestValidateCheckoutHost* (unchanged) |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A card whose workspace root holds a denied path beside its checkout (for example a skill folder linked from ~/.claude that lives in the same repos folder) starts its author run. The root still may not sit inside a protected path; the checkout and its Git folders still may not overlap one in either direction; the daemon home and login folders still may not overlap the root in either direction. Runner tests and Go vet (linux, darwin) pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
