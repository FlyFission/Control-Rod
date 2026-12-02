# Risk: Concurrent agents, worktree isolation and merge-conflict handling qualified end to end

- **The suite is a test, not a guarantee.** It pins the daemon's own mechanics under concurrency (fake runtime, real git worktrees, real process groups). It does not qualify third-party agent CLIs under load; the runtime sandbox and attestation gates carry that.
- **Conflict wording reaches the card from GitHub's own state.** `mergeable: CONFLICTING` is read only while a pull request is open; `null` (GitHub still computing) says nothing, and no text from GitHub is ever shown, only fixed words. The card tells the reviewer to resolve the branch; Control Rod never merges, and that is the gate.
- **Spec surface.** One additive optional field on `PullRequestWatch`; older readers ignore it, and the regenerated outputs keep the drift check green. Trust-surface change, signed off by the sole maintainer before the edit (Signature table in [ship](ship.md)).
- No new authority: the suite exercises existing custody and containment; nothing shipped changes behavior except the card's conflict words.

## Selected mode

- **Mode:** Standard
- Basis: a trust surface is touched; reversible by revert.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The stress suite runs seven concurrent jobs across independent worktrees of one shared repository with overlapping files and a shared resource, one cancelled mid-flight, and holds: no cross-worktree writes, no orphaned processes, no silent overwrites, exclusive custody under load re-claimable after release, and a branch never handed to two runs silently. A conflicting pull request says so on the card and merges nothing. `docs/daemon.md` states the suite, the gate, the limits and the supported environments. Daemon, API and web tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
