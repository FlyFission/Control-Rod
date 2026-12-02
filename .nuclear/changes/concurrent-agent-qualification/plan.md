# Plan: Concurrent agents, worktree isolation and merge-conflict handling qualified end to end

1. The stress suite (`daemon/internal/runner/stress_concurrent_test.go`): one base repository, seven worktrees on their own branches, seven concurrent author runs through the real Prepare / Command / Execute path with the fake runtime, overlapping edits to one file, one shared read-only resource, the third run cancelled mid-flight; assert isolation, empty process groups, exclusive and re-claimable custody, an eighth run refused, and git's own refusal of a second worktree on one branch.
2. The conflict half of the review gate: gh's `mergeable` read beside the existing fixed words, `PullRequestWatch.conflicts` (spec, additive), the card's conflict wording.
3. `docs/daemon.md`: a Concurrent runs section naming the suite, the never-merge gate, the limits and the supported OS environments.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The stress suite runs seven concurrent jobs across independent worktrees of one shared repository with overlapping files and a shared resource, one cancelled mid-flight, and holds: no cross-worktree writes, no orphaned processes, no silent overwrites, exclusive custody under load re-claimable after release, and a branch never handed to two runs silently. A conflicting pull request says so on the card and merges nothing. `docs/daemon.md` states the suite, the gate, the limits and the supported environments. Daemon, API and web tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
