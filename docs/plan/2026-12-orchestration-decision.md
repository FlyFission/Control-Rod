# Orchestration: a decision for the owner (issue #126)

- Status: proposed, for the owner's decision. Nothing here is decided.
- Date: 2026-12-07
- Issue: #126, "Evaluate orchestration, task decomposition and dependency scheduling"
- Evidence: `services/api/test/dependency-readiness.test.ts`, `services/api/test/orchestration-demo.test.ts`, and the [walkthrough](../orchestration-walkthrough.md)

## Summary

- The question: is Control Rod a visual manager for many sessions that a person schedules, or a coordinator that hands out work on its own?
- ADR 0024 points to the first. This page recommends the first and asks the owner to confirm it.
- A package's dependencies hold back one step only: a daemon's claim of a queued author run. They do not hold back release, queueing or acceptance. A dependent package can be released and signed while what it depends on is not accepted. Section 2 gives the detail and the options.
- Human checkpoints work as the ADR describes, and the tests show the refusals. No improvement over manual terminals has been measured.
- The proposed ADR text is in section 8. Adding it to `docs/adr/` is the owner's step.

## 1. The question

Two products are possible, and they are different.

- **A human-scheduled council.** A person decides what runs and when. A lead role may propose how to split a project into packages that depend on each other. Nothing runs the resulting graph by itself.
- **An autonomous coordinator.** A lead agent splits the work, releases it, and moves it along without a person at each step.

The issue asks which one Control Rod is building. ADR 0024 does not say in so many words that the second is out. It says: "**The table is the product.** Control Rod leads with seating the agents people already use, each in a role, at one table." And on decision 7: "**You choose where you come in.** Each project has check-in points along a card's path, and the person picks which ones stop for them."

## 2. A gap between "depends on" and what the system does

A person who writes "B depends on A" will expect that B cannot be signed, released or started until A is accepted. The system does something narrower. This is a gap between that expectation and the behaviour. It is not offered here as a defect the owner must fix.

### What a dependency holds back today

One step: a daemon's claim of a queued author run on a package whose status is `released`. The claim skips that run until every package it depends on has a latest revision that is `accepted` (`services/api/src/work.ts:2082-2085`, reader `dependenciesReady` at `services/api/src/work.ts:1088-1095`). The run stays `queued`. There is no hold, no waiting reason and no event.

### What it does not hold back

Each point below is pinned by a test.

- **Release.** The release decision path (`services/api/src/work.ts:4290-4337`) never calls `dependenciesReady`. Test: `dependency-readiness.test.ts`, "can be released and its author run queued, because release and queueing do not look at dependencies".
- **Queueing.** A release queues the author run without a dependency check (`services/api/src/work.ts:4337`, `queueRun` at `services/api/src/work.ts:782`). Same test.
- **Acceptance.** The kernel request has no dependency field (`services/api/src/kernel.ts:30-51`). Test: `dependency-readiness.test.ts`, "(kernel level only, not through the API route) lets the kernel allow an accept with no dependency information at all: the request has no field for it". This one is pinned at kernel level, not through the API route.
- **After the claim.** Once the run is claimed, the package is `in-work` and dependencies are not read again. Test: `dependency-readiness.test.ts`, "does not look at dependencies again after the claim: its in-work author run still logs and completes when the package it depends on is no longer accepted".

### How it looks to a person

- The dependent package reads `released`, and its run reads `queued`. Neither carries a waiting reason. Test: `dependency-readiness.test.ts`, "shows as a waiting figure that names the package it waits for, while its status and run both read released and queued".
- Only `/office/figures` says what it waits for: "Author run waits for WP-DEP-A to be accepted" (`services/api/src/figures.ts:216`, `services/api/src/figures.ts:386-387`).
- The claim is skipped, not blocked, so other work is still handed out. Test: `orchestration-demo.test.ts`, "lets B be released before A is accepted, but does not hand B's author run to a daemon".
- When the dependency is accepted, the run is handed out and the package moves to `in-work`. Tests: `dependency-readiness.test.ts`, "is handed to a daemon, and moves to in-work, once the package it depends on is accepted", and `orchestration-demo.test.ts`, "hands B's author run to a daemon only after a person accepts A".

### Options for closing the gap

| Option | Cost | Trust surface |
|---|---|---|
| **A. Show the wait.** Put "waits for A" on the package and in the runs list, reading the same figure data. | Small to medium. Web and read-side API work only. No change to what is allowed. | None expected. If it needs a new field in an API response, `spec/` is a trust surface and needs the owner's yes. |
| **B. Gate release.** Refuse a release while a dependency is not accepted. | Medium. A new refusal, a message, and a decision on whether a person may override it. It changes who can sign what and when. | Yes, likely. Release decisions run through the kernel and policies (`kernel/`, `policies/`), and a new refusal code may touch `spec/`. Needs the owner's signature. |
| **C. Leave as is.** Keep the claim-only gate and say so in the docs. | None beyond this page and the walkthrough. | None. |

Option A and option C can go together. Option B is the only one that changes what a person is allowed to sign. Releasing early is sometimes wanted (a person may want B signed and ready while A is still in check), which is a reason to ask before gating.

## 3. What exists today, block by block

The issue lists seven building blocks. Each is cited to code or a test.

**Task graph.** A package carries `depends_on`. The database refuses a dependency on a package that does not exist and a cycle. Tests: `dependency-readiness.test.ts`, "a dependency on a package that does not exist" and "a dependency cycle, with no row written for the refused edge". A draft edit refuses an unknown or self dependency with a 400 (`services/api/src/work.ts:1098-1105`). The table is built in `services/api/src/db/migrations/013-dependencies.ts`. Nothing runs the graph as a whole; the one scheduling effect is the claim gate above.

**Ownership.** Author and checker seats are cast by role (ADR 0023). A run belongs to a package and a package to a project. The demonstration uses a different runtime for the author and for the check (`orchestration-demo.test.ts`, "stops a checked package at the person: C has passed its check, is not accepted and has no further run, until someone accepts").

**Retries.** A failed check can send the author round again, up to a fixed round limit (`MAX_ROUNDS`, `services/api/src/work.ts:107`, used at `services/api/src/work.ts:4052`). A person can requeue a stopped run (`services/api/src/work.ts:3010-3020`). There is no retry policy for a graph as a whole.

**Budgets.** A budget limits use per organisation, project or agent. A hard cap is allowed only on minutes, the one unit Control Rod reserves before dispatch (`services/api/src/budgets.ts:84-92`). A run held by a budget shows it as a waiting cause (`services/api/src/budgets.ts:97`). No budget is set per graph.

**Human approval boundaries.** Pinned by the demonstration, through the real options and decision routes (`orchestration-demo.test.ts`):
- A person's accept on a draft is refused, 409 `wrong-state` (first test, "proposes all three: drafted by the intake run, not released, and no work starts").
- A person's accept on a released package that has not yet run is refused, 409 `wrong-state`, and so is a second release (test "lets B be released before A is accepted, but does not hand B's author run to a daemon").
- An accept after the author run but before the check has passed is refused, 409 `missing-pre-check` (test "starts A only when a person releases it, and holds B while A waits to be accepted").
- A daemon cannot decide: 403 (test "stops a checked package at the person: C has passed its check, is not accepted and has no further run, until someone accepts").
- Decisions are readable from `GET /packages/:id` in `decisions`, with the kind, the actor, the revision and the passkey assertion (`services/api/src/work.ts:651-673`).
- Where the person comes in is a choice, in ADR 0024 decision 7. Plan approval is described in `docs/superpowers/specs/2026-11-18-plan-approval-design.md`.

**Decomposition by the intake role.** The intake run returns drafts, and the control plane writes them as packages (`services/api/src/work.ts:3780`, `finishIntake`). Skill workflows already let the intake role propose several packages that name what blocks them in `depends_on` (`docs/patterns/skill-workflows.md:58`). In the demonstration the intake run returns three drafts, and none is released (`orchestration-demo.test.ts`, "proposes all three: drafted by the intake run, not released, and no work starts"). No second mechanism is needed for a lead role.

**Criteria protection.** An author run cannot change its package's acceptance criteria or its signed body, whatever it sends back. Test: `dependency-readiness.test.ts`, "cannot change its acceptance criteria or its signed body, whatever it sends back". Author-run completion has no code path that writes package bodies; only intake does (`services/api/src/work.ts:3780`). An edit to a released package is refused (`services/api/src/work.ts:741`).

## 4. Options

| Option | What it is | Cost | Risk |
|---|---|---|---|
| **1. Human-scheduled council** | A lead role may propose a decomposition into dependent packages. A person authorises each release at the check-in points of ADR 0024 decision 7. Nothing executes the graph on its own. | Low. The pieces exist. Closing the gap in section 2 is optional. | Slower for a large graph, since a person acts at each release. The wait is hard to see until option A of section 2 is done. |
| **2. Assisted scheduling** | As option 1, plus a person can ask the system to release the next ready package after a standing signed approval. | Medium to high. Needs a standing approval that skips a signature, which ADR 0024 says is a kernel change. | Touches the kernel and policies. A release the person did not read. |
| **3. Autonomous coordinator** | A lead agent releases, runs and accepts without a person. | High. New scheduler, new kernel rules, new failure handling. | Removes independent sign-off, which the product is built around. Conflicts with ADR 0024 decision 7 as written. |

## 5. Recommendation and what would change it

**Recommendation: option 1.** It matches ADR 0024, it is what the demonstration already runs, and it keeps a person's signature on every release and every acceptance. It also keeps the issue small: a document, a demonstration and a decision.

For the gap in section 2, the recommendation is option A (show the wait) when someone next works on the board, and option C until then. Option B should wait until a user asks to be protected from an early release.

What would change this:
- Evidence that people sign releases without reading them, which would argue for tighter gating (option B), not for less human review.
- A measured case where the human step is the bottleneck and the standing-approval design in ADR 0024 decision 7 is not enough. That would reopen option 2.
- Nothing in this document argues for option 3.

## 6. Three states, and where each is recorded

The demonstration pins these three states (`orchestration-demo.test.ts`, the whole `describe`; walkthrough section "The three states").

| State | Meaning | Where it is recorded |
|---|---|---|
| **Proposed plan** | Drafted by a run or a person, not released. Package status `draft`, no run, no decision. | The package row and `depends_on` (`GET /packages/:id`). |
| **Authorised execution** | A person signed the release. Status `released`, then `in-work` and `in-verification`. | A signed `release` decision in `decisions` (`services/api/src/work.ts:651-673`), and the runs. |
| **Verified outcome** | Checked, then accepted by a person. Status `accepted`. | A signed `accept` decision after a passed check, with its assertion. |

Today the three are per package. There is no view of them for a whole graph. Option A in section 2 would be a step toward one.

## 7. How an improvement over manual terminals would be measured

It has not been measured. This page makes no claim of improvement.

What could be counted, and by which tool:
- Terminal windows and prompts a person types per project: counted from a recorded session by a script written for the purpose (not yet written).
- Human decisions per project: the count of rows in `decisions`, read from `GET /packages/:id` by a script.
- Time from capture to accepted: from run and decision timestamps, by the same script.
- A like-for-like manual run of the same project, timed by the person doing it.

Each figure would come from a command whose output is pasted into a change record, as AGENTS rule 5 requires. The existing seven-run stress test (`daemon/internal/runner/stress_concurrent_test.go`) shows concurrent runs. It does not compare against manual work.

## 8. Proposed ADR text (for the owner to adopt)

This section is a proposal. It is not an ADR, and no file has been added under `docs/adr/`. The number is the owner's to choose. The ADR proposed for issue #128 (outside workspaces) is in an open pull request and may take the next number.

> **ADR NNNN: Control Rod is a council with a human scheduler**
>
> - Status: Proposed
> - Relates to: ADR 0024 (council first), ADR 0023 (role casting)
>
> **Context.** Issue #126 asks whether Control Rod is a visual manager of many sessions or a coordinator that delegates on its own. ADR 0024 says the table is the product and that a person chooses where to come in. It does not say whether a lead agent may run a graph of packages by itself.
>
> **Decision.**
> 1. Control Rod does not execute a graph of packages on its own. A person releases each package.
> 2. A lead role may propose a decomposition into packages that name what blocks them in `depends_on`. A proposal is a draft. It starts nothing.
> 3. A person authorises each release at the check-in points of ADR 0024 decision 7. A daemon cannot decide.
> 4. An author run cannot change its package's acceptance criteria or its signed body.
> 5. Three states are kept apart: proposed plan (a draft), authorised execution (a signed release) and verified outcome (a passed check and a signed accept).
> 6. A dependency holds back a daemon's claim of an author run until what it depends on is accepted. Whether it should also hold back release is left open, and is decided separately.
>
> **Consequences.** No scheduler is built. A standing approval that lets a release proceed without a signature stays a separate kernel change that needs the owner's signature (ADR 0024 decision 7). A review of this decision is due if a measured case shows the human step is the bottleneck.
>
> **Alternatives considered.** An autonomous coordinator: rejected for now, because it removes independent sign-off. Gating release on dependencies: not decided here.

## 9. Relation to other decisions

- **ADR 0024.** This page works inside it. It adds the answer to a question the ADR leaves open, and it uses decision 7's check-in points as the place a person authorises a release.
- **ADR 0023.** Role casting is unchanged. Check roles do not fail over.
- **The ADR proposed for issue #128 (outside workspaces).** It is proposed, in an open pull request, and is not on this branch. This page does not depend on it. If outside workspaces are adopted, a package that depends on work in another workspace would need its own answer, which this page does not give.

## 10. What this page does not show

- No measurement. See section 7.
- No test of a graph with more than a few packages, several daemons, restarts or races. The demonstration is one API and one pretend daemon (walkthrough, "What it does not show").
- No model ran in the demonstration. It says nothing about how well a model decomposes work.
