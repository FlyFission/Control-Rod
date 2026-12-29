# Control Rod documentation

## Start here

- [quickstart-check.md](quickstart-check.md): run `controlrod check` on any git branch or GitHub PR in 30 seconds, and verify PR receipts offline
- [getting-started.md](getting-started.md): run it, test it, change it
- [team.md](team.md): serve a team from one machine: an HTTPS address, invitations, roles and the audit export
- [phone.md](phone.md): Chat on your phone's Home Screen, reached over Tailscale
- [status.md](status.md): what works, what is stubbed, [scope focus and frozen areas](status.md#scope-focus-and-frozen-areas), and the known failures
- [collaboration.md](collaboration.md): issues, branches, reviews, merges, labels, the project board and Dependabot policy

## Why it is built this way

- [`adr/`](adr/): architecture decision records, one per decision
- [threat-model.md](threat-model.md): what Control Rod defends against, and what it cannot
- [boundary.md](boundary.md): what Control Rod is not, and how it fits inside a QA program
- [incident-response.md](incident-response.md): what to do when something goes wrong, in four steps
- [auditing.md](auditing.md): how an auditor samples Control Rod's records and checks a proof offline with `pnpm cr verify`
- [acceptance-receipt.md](acceptance-receipt.md): the client-ready receipt for an accepted package, what is on it, what is not recorded yet, and its limits
- [qa-standards.md](qa-standards.md): how Control Rod's controls line up with 10 CFR 50 Appendix B, NQA-1, ISO 9001 and other quality standards, with the gaps marked (no compliance claim)
- [crosswalk.md](crosswalk.md): how one control spine serves Software and Capital Projects modes
- [`sqa/`](sqa/): the software quality assurance package for Control Rod itself
- [`patterns/`](patterns/): ideas borrowed from other projects, written under the clean-room rule
- [`research/`](research/): scripted studies (`second-checker/`, `user-demand-2026-11/`, `outside-perspectives-2026-11/`) with inputs, outputs and digests
- [`research/architecture-audit-2026-12/`](research/architecture-audit-2026-12/README.md): a code-first architecture, security and simplification audit (issue #127): a request trace, findings, a keep/simplify ledger and a roadmap. A self-check, not an independent review
- [reading-comfort.md](reading-comfort.md): type, contrast and live-output rules for the web app, and where tests keep them

## Running and operating it

- [owner-pilot.md](owner-pilot.md): the owner's step-by-step run, including recovery
- [guided-preparation.md](guided-preparation.md): from a rough request to a pinned release and criterion-based acceptance
- [daemon.md](daemon.md): the run daemon
- [module-boundaries.md](module-boundaries.md): who owns the worktree, process and lease lifecycles in the API repository module and the daemon
- [test-database.md](test-database.md): how the API tests find or build PostgreSQL 17
- [preparation-recovery.md](preparation-recovery.md): backup and restore
- [`commands/`](commands/): command inventory and database roles
- [`office-view/`](office-view/): the office view and its acceptance status
- [`third-party/`](third-party/): third-party notices

## Specs and plans

Design specifications and implementation plans live in [`superpowers/specs/`](superpowers/specs/) and [`superpowers/plans/`](superpowers/plans/), with execution ledgers in `superpowers/execution/`. A change to how work gets approved, signed or trusted also has a record under [`../.nuclear/changes/`](../.nuclear/changes/) ([AGENTS.md](../AGENTS.md) rule 1).

- [Platform buildout specification](superpowers/specs/2026-10-23-platform-buildout-design.md)
- [Workbench ontology specification](superpowers/specs/2026-10-29-workbench-ontology-design.md), which maps each of its sections to the Platform Plan in its [alignment table](superpowers/specs/2026-10-29-workbench-ontology-design.md#2-platform-plan-alignment)
- [Guided preparation](superpowers/specs/2026-10-22-guided-preparation-design.md)
- [Plan approval in runs](superpowers/specs/2026-11-18-plan-approval-design.md): a planning run, a signed plan, then a work run bound to it (proposed)
- [Multi-provider agents design plan](plan/multi-provider-design-plan.md) and the [handoff](plan/HANDOFF.md) for the work that follows it
- [Live updates: one push channel](plan/2026-12-live-push-channel-proposal.md) and the [quiet daemon claim](plan/2026-12-quiet-daemon-claim-proposal.md): the spec, runner and ADR parts of the push channel, for the owner's signature (proposed)
- [Orchestration: a decision for the owner](plan/2026-12-orchestration-decision.md): human-scheduled council or autonomous coordinator, with the evidence from the dependency tests and the [walkthrough](orchestration-walkthrough.md) (proposed)
- [Role casting](superpowers/specs/2026-11-16-role-casting-design.md): domain agents per role in both modes, the signed casting sheet that picks each role's model, and the trials that earn a cast (draft; [ADR 0023](adr/0023-role-casting.md) proposed)
- [Board redesign](superpowers/specs/2026-11-06-board-redesign-design.md), implemented slice by slice from its [plan](superpowers/plans/2026-11-06-board-redesign.md)
- [Program gap analysis](superpowers/specs/2026-11-08-program-gap-analysis.md): SWOT and ranked end-user and program gaps against the agent-board field, with the roadmap after the board slices
- [Adoption and retention analysis](superpowers/specs/2026-11-08-adoption-and-retention-analysis.md): from the end user's chair, what stops it spreading, what makes someone install and never use it, stop after a week, uninstall, or keep it out of the working day, with countermeasures

### Overlay themes

- [Interchangeable overlay specification](superpowers/specs/2026-10-25-overlay-themes-design.md)
- [Fifteen-world catalog and art briefs](superpowers/specs/2026-10-25-overlay-themes-catalog.md)
- [Implementation plan](superpowers/plans/2026-10-25-overlay-themes.md)
- [Working Worlds user guide](overlay-themes/user-guide.md)
- [Art authoring and release workflow](overlay-themes/asset-workflow.md)
- [Change basis and verification](../.nuclear/changes/overlay-themes/basis.md) and [execution and remaining review decisions](../.nuclear/changes/overlay-themes/execution.md)

The overlay design and plan were approved for implementation on 2026-10-26. The implementation includes fifteen original worlds, a shared Floor engine and a standalone local draft preview. Pack-specific human art and distribution approval is separate from implementation.

## The Platform Plan

The full platform plan (product, architecture, security, domain model, flows, typicals, experience and business) is the Control Rod Platform Plan, an owner-held document with ten tabs (Overview, Build or borrow, Architecture, Security and compliance, Domain model, Flows, Typicals, Large-project typicals, Experience, Business). It is not public; contributors work from the records here, which cite it by tab. If you are a collaborator and need it, ask the owner.
