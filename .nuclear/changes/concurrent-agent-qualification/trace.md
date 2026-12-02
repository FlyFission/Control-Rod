# Trace: Concurrent agents, worktree isolation and merge-conflict handling qualified end to end

| Need | Change | Evidence |
| --- | --- | --- |
| Seven concurrent jobs, no cross-worktree writes | the stress suite's fixture and per-worktree assertions | `TestSevenConcurrentRunsAcrossWorktreesStayIsolated` |
| No orphaned processes, also under cancellation | Execute's containment plus per-run receipts asserted empty | same test, third run cancelled mid-flight |
| Checkout cleanup and custody under load | release removes run directories; an eighth run on a held checkout refused; re-claim after release | same test; `TestASecondAuthorRunOnTheSameCheckoutIsRefusedNotShared` (existing) |
| Branch collisions | git refuses a second worktree on a checked-out branch | `TestAWorktreeBranchCannotBeTakenTwice` |
| Conflicts are review items with preserved artifacts, never auto-merged | both runs' patches kept on their branches; git's three-way merge refuses the overlap; the card says the branch conflicts and names the reviewer's move | stress suite's `stressAssertConflict`; `PullRequestLine` conflict wording; `watchFromFacts` `mergeable` mapping |
| Limits and supported OS environments documented | the Concurrent runs section | `docs/daemon.md` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The stress suite runs seven concurrent jobs across independent worktrees of one shared repository with overlapping files and a shared resource, one cancelled mid-flight, and holds: no cross-worktree writes, no orphaned processes, no silent overwrites, exclusive custody under load re-claimable after release, and a branch never handed to two runs silently. A conflicting pull request says so on the card and merges nothing. `docs/daemon.md` states the suite, the gate, the limits and the supported environments. Daemon, API and web tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
