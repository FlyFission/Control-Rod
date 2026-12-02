# Ship: Concurrent-agent qualification: the stress suite, conflict visibility and the limits

Release decision: **draft, not yet mergeable.** The pull request stands open as a draft; the sign-off below covered preparing the trust-surface edits, exactly as asked, and merging this head needs its own recorded yes at the pull request, per docs/collaboration.md#sole-maintainer-sign-off. CI is green either way.

- Rollback: revert the merge; the suite, the spec field and the card wording all revert with it, and the regenerated outputs regenerate back.
- Monitoring after merge: the stress suite runs in CI with the daemon tests (`go test -race ./...` in the gates job); a real conflicted pull request on a real card is the first live read of `mergeable`.

## Signature

| Field | Entry |
|---|---|
| Decision | **Approved for preparing the edits**: adding the stress suite to `daemon/internal/runner/` and the additive `conflicts?: boolean` field on `PullRequestWatch` in `spec/`, with regenerated outputs. It did not cover merging the pull request; that yes is asked at its head. Recorded by the agent; not the owner's signature. |
| Question | "1. The #119 stress suite: where may it live? The suite needs in-package access to unexported runner internals (Prepare, Command, Execute, NewReceipt), the same as every existing runner test; a Go test outside `daemon/internal/runner/` cannot white-box test it, and `tests/e2e/` today holds practice fixtures, not a Go harness. An e2e harness would drive the daemon binary against a fake control plane: bigger build, weaker assertions. / 2. Merge-conflict visibility on the card: may I touch the spec? One additive optional field on PullRequestWatch in `spec/api.tsp`: `conflicts?: boolean`, true when GitHub reports the branch conflicts with its base. Regenerates `openapi.json` and `schema.d.ts`; pr-watch reads gh's `mergeable`; the card says the PR is conflicted and that Control Rod merges nothing." |
| Answer | 1: "Yes: add the stress suite to `daemon/internal/runner/stress_concurrent_test.go` (my recorded yes for that gated path)". 2: "Yes: add that exact field and regenerate (my recorded yes for `spec/`)". Both options chosen in the owner's sign-off form by the owner. |
| When and where | 2026-12-02 02:53 AM America/New_York (UTC-05:00), the owner's sign-off form answered in the owner's chat with the agent |
| Tree when asked | `4fcb1f1` plus no trust-surface edits: the spec and runner edits were made after the yes, exactly as asked |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The stress suite runs seven concurrent jobs across independent worktrees of one shared repository with overlapping files and a shared resource, one cancelled mid-flight, and holds: no cross-worktree writes, no orphaned processes, no silent overwrites, exclusive custody under load re-claimable after release, and a branch never handed to two runs silently. A conflicting pull request says so on the card and merges nothing. `docs/daemon.md` states the suite, the gate, the limits and the supported environments. Daemon, API and web tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
