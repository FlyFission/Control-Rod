# Ship: Send work back, and see why it stopped, from the terminal

Release decision: **ship once CI is green**, on the owner's recorded yes below. Trust surfaces: `scripts/`, `daemon/internal/runner/` and `services/api/src/auth.ts` (comments only). The rule itself changes in `services/api/src/app.ts`, which is not on that list and is named here because it matters most.

- Rollback: revert the merge. No data or migration; returns already made stay on the record.
- Monitoring after merge: send one real card back from the terminal with a press, and one that needs a hardware key, and confirm the note reaches the next revision.
- Limits: signing was tested with a software stand-in for the security key, never a hardware one. Linux only.

## Signature

Recorded by the authoring agent, not signed for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 531: `scripts/`, `daemon/internal/runner/`, `services/api/src/auth.ts` (comments only), and the rule in `services/api/src/app.ts` |
| Question | "Do you approve merging pull request #531 into `main` once its checks pass, including its changes to `scripts/`, `daemon/internal/runner/` and `services/api/src/auth.ts` (comments only), and the new rule in `services/api/src/app.ts` that lets the terminal send work back without a security key?" (Claude Code session) |
| Answer | Ben Huffer: "Yes" |
| Given | 2026-12-21, shortly before 22:41 EST |
| Head when asked | `0142bdab` |
| Later changes | This record only |
| Limit | Covers PR 531; merged only on green CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`controlrod send-back <card> "<note>"` and r on the terminal room's decision card return work with a note, by a press where the project's signing settings take one and by a checked security key signature where they ask for one; without a note nothing is recorded. From the terminal, release, accept and reject still need the signature. `controlrod cards` says "Did not finish" with the reason for a card whose run ended, and what holds a card that has not started. In a terminal, a task for a repository outside the Repo folders asks once before adding its folder; anywhere else nothing is added. Launcher, terminal, daemon and API tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
