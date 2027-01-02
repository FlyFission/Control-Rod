# Verification: local models that take cards

| Evidence ID | Status | Claim and limit | Artifact |
|---|---|---|---|
| E-01 | pass | The seat reaches the named server and nothing else, through the real Linux fence: two outside hosts, a second server on the same computer, direct dials and a command's dial are all refused, and the server saw only the chosen model. Scripted OpenCode. | `TestOpencodeLinuxLocalSeatReachesOnlyItsModelServer` |
| E-02 | pass | Real OpenCode 1.19.6 and 2.7.0 edit a linked worktree in the Linux fence on a stand-in model server. Commits and hooks stay blocked. | `TestCheckoutAuthorQualification`, local run |
| E-03 | pass | Real OpenCode 2.4.1 on macOS, on two real local models of 35B and 27B: the same test passes on the first try, in 184 s and 33 s. The first shared its server with another job, so the times do not compare the models. A tiny task, not a real card. OpenCode 1.x has not been run on a Mac. | owner's Mac, commit `389d2fa` |
| E-04 | pass | Another vendor's check counts on local work; the same vendor's, an unclear name's and a local checker's do not. Through the compiled kernel. | `services/api/test/kernel-boundary.test.ts` |
| E-05 | pass | `go test ./...` in `daemon`: every test but `TestRunCheckGitDiffNeutralizesTextconvOverridesAndReadsBaseCriteria`, which fails the same way on `main` in this container. `TestEgressLedgerCountsBytesBothWaysForAnAllowedConnect` failed once under load and passed nine times alone. | local run |
| E-06 | pending | A real issue written by a local model as a card. | owner's Mac |

## Evidence custody and coupling

| Evidence ID | Actor | Context | Mechanism | Authority | Resource | Classification | Admissibility / residual-risk disposition |
|---|---|---|---|---|---|---|---|
| E-01, E-02, E-04, E-05 | coupled: implementing agent | coupled: implementation session | separated: deterministic local test tools | separated: owner retains merge decision | coupled: cloud container | self-check | [Ship limits](ship.md) |
| E-03 | coupled: implementing agent | coupled: implementation session | separated: real OpenCode and real models | separated: owner retains merge decision | separated: owner's Mac | self-check | [Ship limits](ship.md) |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Seat this extends: [opencode-seat](../opencode-seat/ship.md), [checkout-authors](../checkout-authors/ship.md). One family table: [kernel-boundary](../kernel-boundary/ship.md). Direction: [ADR 0028](../../../docs/adr/0028-all-day-workspace.md).

## Exit criteria

A card whose author is OpenCode with a `local/NAME` model is written by that model on the model server the person named on the same computer, with the internet off, behind the fences OpenCode already has and with that server as the run's only destination. OpenCode starts on macOS. Another vendor's agent can check the work and have the check count, when the model's name plainly says whose open weights it is. A local model never counts as the check. One real issue has been finished this way on a Mac, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
