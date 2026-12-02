# Basis: Concurrent agents, worktree isolation and merge-conflict handling qualified end to end

Issue #119 (P0) asked for the part still to build after the Phase 2 audit: the repeatable multi-job stress suite (7 concurrent jobs across independent worktrees with overlapping files), checkout cleanup / branch-collision handling, the explicit merge-conflict review gate, and documented limits and supported OS environments. Concurrent claims and single-checkout exclusion were already pinned (`services/api/test/runs.test.ts`, `daemon/internal/runner/checkout_hardening_test.go`).

This change builds the suite (`daemon/internal/runner/stress_concurrent_test.go`), adds the conflict half of the review gate (a pull request whose branch conflicts with its base says so on the card, and nothing merges on its own), and documents the limits, environments and the gate in `docs/daemon.md`.

## Trust surfaces

`spec/api.tsp` (one additive optional field, `conflicts?: boolean` on `PullRequestWatch`) with its regenerated outputs (`spec/generated/openapi/openapi.json`, `services/api/src/preparation/schema.d.ts`), and `daemon/internal/runner/` (the new test file). Signed off by the sole maintainer before the edit; see the Signature table in [ship](ship.md).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The stress suite runs seven concurrent jobs across independent worktrees of one shared repository with overlapping files and a shared resource, one cancelled mid-flight, and holds: no cross-worktree writes, no orphaned processes, no silent overwrites, exclusive custody under load re-claimable after release, and a branch never handed to two runs silently. A conflicting pull request says so on the card and merges nothing. `docs/daemon.md` states the suite, the gate, the limits and the supported environments. Daemon, API and web tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
