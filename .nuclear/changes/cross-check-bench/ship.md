# Ship: cross-vendor checking benchmark

Release decision: **the owner authorized the merge on 2026-12-27** (see the decision at the end); merge on green CI. No run is authorized: the open policy values and the go for calibration stand.

- **Proposed:** merge `bench/cross-check/` (harness rebuilt to DESIGN.md v3.3) and the `pnpm cr bench` subcommand, after blind code review by Codex on Astra and Antigravity on Neon. Round 1 and the confirmation round found it not ready; round-2 fixes are in. Agent confinement is now a per-call Linux container with a per-call egress allowlist proxy (DESIGN v3.4 rev 2, accepted by both reviewers). The image build and no-model boundary checks run on the owner's Mac, then a third code round decides.
- **Not claimed:** any result about cross-vendor checking. The fixture numbers come from stub agents.
- **Not claimed:** the real CLI calls, isolation probes against real CLIs, the billing-route check and the SWE-bench grader have not run. Calibration exercises them and stops on any failed probe or control.
- **Owner decisions still open:** the policy values in `configs/verified-historical.json` (calendar horizon, call and token caps, timeouts) before `init`, and the go for calibration.

Rollback: revert the commit. Nothing else reads `bench/`. Study directories are self-contained.

### Owner decision, 2026-12-27

The owner was asked about the two remaining pull requests after their branches had been brought current with main and CI had gone green. Recorded by the agent from the owner's own instruction; the agent does not sign for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 172 to main once CI is green: the `bench/cross-check/` harness and the `pnpm cr bench` subcommand. The merge alone; not a run |
| Question | The owner's instruction in the omp session, 2026-12-27: "merge 512 and 172 once CI is green if nothing else blocks them", held back while E-04 was open; the owner then reported the confirmation round passed on the Mac, both reviewers ready, and said "merge 172" |
| Answer | That instruction and that report, Ben Huffer. The blocker had closed: the Round-5 fixes were confirmed ready by both reviewers (E-04 closed), the branch was current with main and CI green |
| Still open | The policy values in `configs/verified-historical.json` before `init`, and the go for calibration. The Codex probe decline and the new study it needs are unchanged. Nothing runs on the owner's Mac until the owner says go |
| Limit | Merge only. No study, no model calls, no calibration |

Monitoring after merge: each `share.md` is read against its released `results.json` before posting.


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`pnpm cr bench` implements DESIGN.md v3.3: a frozen protocol, calibration then sizing then phase 1, isolated single-commit workspaces with isolated sign-in, matched capabilities, the failure taxonomy, grading by test ID with controls, a blind adjudication queue built before evaluation, the frozen statistics, and a release gate. Every step is started by hand and refuses to run out of order. Subscription billing is verified before any call; no API key is used. The offline tests pass with no network and no model calls. Nothing runs on the owner's Mac until the owner says go for calibration.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
