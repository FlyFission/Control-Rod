# Ship: A question nobody answers takes the agent's own suggestion

Release decision: **the owner signed off on 2026-12-25** (see the second signature); merge on green CI. This changes what Control Rod may do on its own and touches `spec/`.

- Rollback: revert the merge, or set `CONTROLROD_QUESTION_TIMEOUT_SECONDS=0` to turn policy answers off. No data or migration; answers already given stay on the record.
- Monitoring after merge: on the owner's Mac, a card whose author asks with a recommendation goes on about 10 minutes later and stops once at review; the card says "Took the agent's suggestion"; the `package.answer` event's actor is the system with `by_policy`.
- Limits: tested with the fake runtime and the harness's scripted provider on Linux. A card whose answer was taken by policy is never accepted by policy, even under Light: after its check passes it stops at review with the note and Send back, so on a Light project the question no longer waits, but acceptance does. The skip list of refused questions lives in the API process's memory (lost on restart, rebuilt by one refusal each). No per-project wait.

## Signature

| Field | Entry |
|---|---|
| Decision | Merge PR 515: a question nobody answers takes the agent's recommended option (spec/api.tsp and regenerated spec/generated/**) |
| Question | Decision card "Yes to PR 515 changing: daemon/internal/runner/ (daemon, readiness, setup, tests_baseline, tests_baseline_test, tests_gate, usage, usage_test .go), daemon/cmd/controlrod/ (main, readiness .go), scripts/cr.mjs, spec/ (work.tsp, api.tsp, generated/**), .github/workflows/autonomy.yml?" (thread "Design the engineering swarm program") |
| Answer | Ben Huffer pressed "Yes, change those files" |
| Given | 2026-12-14T16:00:12Z |
| Head when asked | `3c8fbbe` |
| Later changes | `b1f4bad` (daemon/internal/runner/tests_baseline.go: runtimes in the base-check key resolved through version-manager shims), `c05bed8` (.github/workflows/autonomy.yml keeps the harness exit status; tools/autonomy-harness/run.mjs real work path), a merge of main, this Signature table, and .github/workflows/autonomy.yml running macOS only when started by hand (its pull request runs reached the time limit) with the harness log kept; all within the files the card named |
| Limit | Covers PR 515; merged only on green CI |

### Second signature, 2026-12-25

The pull request was rebuilt as PR 528 after the card's files changed again, so the owner was asked again ([condition 2](../../../docs/collaboration.md#sole-maintainer-sign-off)). Recorded by the agent from the owner's own answer; the agent does not sign for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 528 to main once CI is green: a question nobody answers takes the agent's recommended option, with the restart counting only watched time (`daemon/internal/runner/`, `daemon/cmd/controlrod/`, `scripts/cr.mjs`, `spec/`, `.github/workflows/autonomy.yml`) |
| Question | Form in the owner's omp session on 2026-12-25: "Drafts whose only blocker is your recorded yes — sign off which?" The option for this pull request read: "#528 Restart no longer answers old questions all at once (changes what Control Rod does on its own)". The form's introduction said this draft's only blocker was the owner's recorded yes |
| Answer | Ben Huffer checked #528 among the three he signed off |
| Given | 2026-12-25, in the owner's omp session, as the form's answer |
| Head when asked | `18c4bd1da71f721922a8773cd2fb1be8e5241732` |
| Later changes | The record commit only (`.nuclear/` is not a trust surface) |
| Limit | Covers PR 528 as it stood when asked; merged only on green CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When an author's question carries a recommended option and nobody answers within the wait (default 10 minutes, `CONTROLROD_QUESTION_TIMEOUT_SECONDS`, 0 turns it off), Control Rod answers with that option through the same answer path a person uses, on the record as the system actor with `by_policy`, and the card says "Took the agent's suggestion". Never without a recommended option, never on safety or material grade or other non-routine work, never with three-way communication on or on a card a person released by hand, never without a signing policy that lets cards start on their own. A person's answer racing the sweep wins once. A card whose answer was taken by policy is never accepted by policy: it stops at review with the answer shown and Send back offered. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
