# Ship: Concurrent-agent qualification: the stress suite, conflict visibility and the limits

Release decision: **merged.** Pull request #280 merged at head `c228cd7` as merge commit `bac3200`. The owner's yes for that head is in the Signature table below.

- Rollback: revert the merge; the suite, the spec field and the card wording all revert with it, and the regenerated outputs regenerate back.
- Monitoring after merge: the stress suite runs in CI with the daemon tests (`go test -race ./...` in the gates job); a real conflicted pull request on a real card is the first live read of `mergeable`.

## Signature

| Field | Entry |
|---|---|
| Decision | **Approved for preparing the edits**: adding the stress suite to `daemon/internal/runner/` and the additive `conflicts?: boolean` field on `PullRequestWatch` in `spec/`, with regenerated outputs. It did not cover merging. Recorded by the agent; not the owner's signature. |
| Question | "1. The #119 stress suite: where may it live? The suite needs in-package access to unexported runner internals (Prepare, Command, Execute, NewReceipt), the same as every existing runner test; a Go test outside `daemon/internal/runner/` cannot white-box test it, and `tests/e2e/` today holds practice fixtures, not a Go harness. An e2e harness would drive the daemon binary against a fake control plane: bigger build, weaker assertions. / 2. Merge-conflict visibility on the card: may I touch the spec? One additive optional field on PullRequestWatch in `spec/api.tsp`: `conflicts?: boolean`, true when GitHub reports the branch conflicts with its base. Regenerates `openapi.json` and `schema.d.ts`; pr-watch reads gh's `mergeable`; the card says the PR is conflicted and that Control Rod merges nothing." |
| Answer | 1: "Yes: add the stress suite to `daemon/internal/runner/stress_concurrent_test.go` (my recorded yes for that gated path)". 2: "Yes: add that exact field and regenerate (my recorded yes for `spec/`)". Both options chosen in the owner's sign-off form by the owner. |
| When and where | 2026-12-02 02:53 AM America/New_York (UTC-05:00), the owner's sign-off form answered in the owner's chat with the agent |
| Tree when asked | `4fcb1f1` plus no trust-surface edits: the spec and runner edits were made after the yes, exactly as asked |

## Signature: merge of head c573470

| Field | Entry |
|---|---|
| Decision | **Approved to merge head `c573470`.** Not carried out: CI on that head was red (`gofmt`, jobs `go` and `daemon-macos`). Recorded by the agent; not the owner's signature. |
| Question | "The merge yes: PR #280 at head `c573470`, changing `spec/api.tsp` + regenerated outputs and `daemon/internal/runner/`. Say the word and I record it in the Signature table and mark the PR ready." |
| Answer | "Yes, sign off and merge #280 at its head" |
| When and where | 2026-12-02 11:50 AM America/New_York (UTC-05:00), the owner's chat with the agent |
| Head when asked | `c57347066973358c3ad4cf3b8cc7a3d62f982383` |

## Signature: merge of head c228cd7

| Field | Entry |
|---|---|
| Decision | **Approved to merge pull request #280 at head `c228cd7`.** Carried out. Merge commit `bac3200`. Recorded by the agent; not the owner's signature. |
| Question | "Yes or no: sign off and merge PR #280 at head `c228cd7`? Trust surfaces on this new head, unchanged in substance from what you already approved except the test fixes above: `spec/api.tsp` plus regenerated outputs, and `daemon/internal/runner/`." |
| Answer | "Yes, sign off and merge #280 at c228cd7" |
| When and where | 2026-12-02, the owner's chat with the agent, before the merge at 12:01 PM America/New_York (UTC-05:00) |
| Head when asked | `c228cd7ad3615b4da9f92b7b7dec2a6f18d206e6` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The stress suite runs seven concurrent jobs across independent worktrees of one shared repository with overlapping files and a shared resource, one cancelled mid-flight, and holds: no cross-worktree writes, no orphaned processes, no silent overwrites, exclusive custody under load re-claimable after release, and a branch never handed to two runs silently. A conflicting pull request says so on the card and merges nothing. `docs/daemon.md` states the suite, the gate, the limits and the supported environments. Daemon, API and web tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
