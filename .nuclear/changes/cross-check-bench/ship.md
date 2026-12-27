# Ship: cross-vendor checking benchmark

Release decision: **hold. Not to be merged.** The owner's instruction of 2026-12-27 was conditional on nothing else blocking; the condition is not met: the blind code review (E-04) is still open, Codex's Round-5 NOT READY (2 blockers, 4 majors) has fixes claimed but no confirmation round. No run is authorized either: the open policy values and the go for calibration stand.

- **Proposed:** merge `bench/cross-check/` (harness rebuilt to DESIGN.md v3.3) and the `pnpm cr bench` subcommand, after blind code review by Codex on Astra and Antigravity on Neon. Round 1 and the confirmation round found it not ready; round-2 fixes are in. Agent confinement is now a per-call Linux container with a per-call egress allowlist proxy (DESIGN v3.4 rev 2, accepted by both reviewers). The image build and no-model boundary checks run on the owner's Mac, then a third code round decides.
- **Not claimed:** any result about cross-vendor checking. The fixture numbers come from stub agents.
- **Not claimed:** the real CLI calls, isolation probes against real CLIs, the billing-route check and the SWE-bench grader have not run. Calibration exercises them and stops on any failed probe or control.
- **Owner decisions still open:** the policy values in `configs/verified-historical.json` (calendar horizon, call and token caps, timeouts) before `init`, and the go for calibration.

Rollback: revert the commit. Nothing else reads `bench/`. Study directories are self-contained.

### Owner decision, 2026-12-27

The owner was asked about the two remaining pull requests after their branches had been brought current with main and CI had gone green. Recorded by the agent from the owner's own instruction; the agent does not sign for the owner.

| Field | Entry |
|---|---|
| Decision | Withheld. The instruction was "merge 512 and 172 once CI is green if nothing else blocks them", and for this pull request something else blocks: the blind code review (E-04) is open. CI green and a current branch are not enough |
| Question | The owner's instruction in the omp session, 2026-12-27: "merge 512 and 172 once CI is green if nothing else blocks them" |
| Answer | That instruction, Ben Huffer. It cleared the branch-currency condition (rebased onto main, the image arm's return restored, head `96784924`) and gave the owner's willingness, both conditional |
| Still open | The confirmation round for the Round-5 fixes: Codex was NOT READY with 2 blockers and 4 majors (Antigravity READY WITH FIXES); the fixes are in but unconfirmed. Then the policy values in `configs/verified-historical.json` before `init`, and the go for calibration. The Codex probe decline and the new study it needs are unchanged. Nothing runs on the owner's Mac until the owner says go |
| Limit | No merge, no run, until E-04 closes with a confirming review and the owner says merge |

Monitoring after merge: each `share.md` is read against its released `results.json` before posting.


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`pnpm cr bench` implements DESIGN.md v3.3: a frozen protocol, calibration then sizing then phase 1, isolated single-commit workspaces with isolated sign-in, matched capabilities, the failure taxonomy, grading by test ID with controls, a blind adjudication queue built before evaluation, the frozen statistics, and a release gate. Every step is started by hand and refuses to run out of order. Subscription billing is verified before any call; no API key is used. The offline tests pass with no network and no model calls. Nothing runs on the owner's Mac until the owner says go for calibration.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
