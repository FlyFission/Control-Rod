# Ship: one-button agent updates

Release decision: **owner signed off on PR #429; merge on green CI.** It changes trust surfaces (`daemon/internal/runner/`, `spec/`, `scripts/generate-runner-schemas.mjs`) and needs the owner's recorded yes.

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge PR #429, which changes `daemon/internal/runner/`, `spec/` and `scripts/generate-runner-schemas.mjs` (sole-maintainer sign-off) | Decision card: "Merge PR 429, the one-button agent updates, now that CI is green?" | Chose "Codex check first, then merge" | 2026-12-10 22:25 America/New_York (2026-12-11 03:25 UTC) | Ben's project thread with the agent | Recorded by the agent; not the maintainer's signature or initials |
| Merge PR #429 after the round-1 Codex fixes, without a second Codex check | Decision card: "Run Codex's second check on your PC before merging PR 429?" | Chose "Merge now" | 2026-12-10 22:46 America/New_York (2026-12-11 03:46 UTC) | Ben's project thread with the agent | Recorded by the agent; not the maintainer's signature or initials |
| Merge PR #557, which changes `daemon/internal/runner/` (`daemon.go`, `updates.go`, `updates_test.go`) and `daemon/cmd/controlrod/` (`agents.go`, `agents_test.go`) (sole-maintainer sign-off) | Decision card: "Merge PR 557, the Codex update fix, once CI is green? It changes protected files daemon/internal/runner/ (daemon.go, updates.go, updates_test.go) and daemon/cmd/controlrod/ (agents.go, agents_test.go)." | Chose "Yes, merge when green" | 2026-12-23 17:10 America/New_York (22:10 UTC) | Ben's project thread with the agent | Recorded by the agent; not the maintainer's signature or initials |
| Merge PR #560, which changes `daemon/internal/runner/custody_test.go` (sole-maintainer sign-off) | Decision card: "Merge PR 560, a one-line test fix, once CI is green? It changes the protected file daemon/internal/runner/custody_test.go." | Chose "Yes, merge when green" | 2026-12-23 21:49 America/New_York (2026-12-24 02:49 UTC) | Ben's project thread with the agent | Recorded by the agent; not the maintainer's signature or initials |

Follow-up of 2026-12-23 (interrupted and broken updates): changes `daemon/internal/runner/` and `daemon/cmd/controlrod/`. Signed off on PR #557 (third row above). Its test follow-up, PR #560, is signed off in the last row; merge on green CI.

## Rollback and monitoring

- Rollback: revert the merge. The card returns to copy-and-run; the two `settings` keys are ignored.
- Monitoring: the daemon log says "updating agents the person asked for" and one line per agent result.

## PR #610 follow-up, 2026-12-30

Draft only. The owner authorized adding a macOS verification workflow in the PR #610 chat on 2026-12-30. The workflow ran for PR #610 only and passed for npm and Homebrew at `588b036` (run 52767017815). Its job was done, so it and its live test were removed on 2027-01-02, before merge. The PR now changes no protected file. Release remains pending. Reverting the follow-up restores the previous layout.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

OB-01 to OB-09 are implemented and tested; the Go, API and web suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
