# Orchestration: a decision for the owner (issue #126)

- Status: proposed, for the owner's decision. Nothing here is decided.
- Date: 2026-12-07 (revised after review the same day)
- Issue: #126, "Evaluate orchestration, task decomposition and dependency scheduling"
- Evidence: `services/api/test/dependency-readiness.test.ts`, `services/api/test/orchestration-demo.test.ts`, `services/api/test/signing-policy.test.ts`, and the [walkthrough](../orchestration-walkthrough.md)

## Summary

- The product already lets the owner choose how far work goes without them. A signed signing policy has three presets. Under two of them (Light and Balanced) a routine package is released with no person at that step, and under Light a passed check is accepted the same way (`services/api/src/signing-policy.ts:43-46`).
- So the open question is narrower than "visual manager or autonomous coordinator". It is: may a lead role propose a decomposition that then runs under the chosen preset, should release wait for dependencies, and how is the wait shown.
- A package's dependencies hold back one step only: a daemon's claim of a queued author run. They do not hold back release, queueing or acceptance. Under a preset that releases on its own, a dependent package is released at intake with no person at that step, and the claim gate is the only thing that orders it after what it depends on.
- Under a preset that releases automatically, criteria drafted by the intake agent go to work with no person reading them first. An author run cannot change them afterwards.
- Recommendation: record the shipped behaviour, show the wait on the package, and leave release ungated for now (section 5). No improvement over manual terminals has been measured.

## 1. The question

The issue asks whether Control Rod is a visual manager of many sessions or a coordinator that delegates on its own. ADR 0024 decision 7 says:

> 7. **You choose where you come in.** Each project has check-in points along a card's path, and the person picks which ones stop for them: approving the plan, release, after the author, after the check, before merge, and after a fall-back. A few presets cover most people, from "the plan only" to "every step", and a card can override its project's setting when it is created. Some stops cannot be turned off: SCRAM, a tripped interlock or spend limit, and a checker that disagrees with the author. Today's behaviour (a passkey to release and to accept) is the default preset. A preset that skips acceptance needs a standing acceptance signed at planning, which is a kernel change and needs the owner's signature.

The ADR already sets a range, from a person at every step to a person at the start only. It does not say whether a lead role may propose a decomposition that runs under a preset. The code has since gone further than the ADR's "default preset" sentence: signing policies exist and are described in section 3.

The kernel part of that sentence is about skipping acceptance. This page does not apply it to release. The kernel already lets a system actor release and accept under a signed policy (`kernel/src/transition.rs:6-13`).

## 2. A gap between "depends on" and what the system does

A person who writes "B depends on A" will expect that B cannot be signed, released or started until A is accepted. The system does something narrower. This is a gap between that expectation and the behaviour. It is not offered here as a defect the owner must fix.

### What a dependency holds back today

One step: a daemon's claim of a queued author run on a package whose status is `released`. The claim skips that run until every package it depends on has a latest revision that is `accepted` (`services/api/src/work.ts:2082-2085`, reader `dependenciesReady` at `services/api/src/work.ts:1088-1095`). The run stays `queued`, with no hold, no waiting reason and no event.

### What it does not hold back, and what each test pins

- **Release by a person.** The decision path (`services/api/src/work.ts:4290-4337`) never calls `dependenciesReady`. Pinned: `dependency-readiness.test.ts`, "can be released and its author run queued, because release and queueing do not look at dependencies".
- **Queueing.** A release queues the author run with no dependency check (`services/api/src/work.ts:4337`, `queueRun` at `services/api/src/work.ts:782`). Pinned by the same test.
- **Acceptance.** Pinned two ways. Through the API: `dependency-readiness.test.ts`, "lets a package be accepted through the API while the package it depends on is not accepted" (B passes its check and a person's signed accept returns 201 while A is only released). At the kernel: "(kernel level only, not through the API route) lets the kernel allow an accept with no dependency information at all: the request has no field for it".
- **After the claim.** Once the run is claimed, the package is `in-work` and dependencies are not read again. Pinned: "does not look at dependencies again after the claim: its in-work author run still logs and completes when the package it depends on is no longer accepted".
- **Release by a policy.** Read from the code, not pinned by any test. A release made by a policy goes through the same decision function (`services/api/src/work.ts:4201-4229`), which does not call `dependenciesReady`. No test combines a dependency with a signing policy.

### How it looks to a person

- The dependent package reads `released`, and its run reads `queued`, with no waiting reason. Test: `dependency-readiness.test.ts`, "shows as a waiting figure that names the package it waits for, while its status and run both read released and queued".
- Only `/office/figures` says what it waits for: "Author run waits for WP-DEP-A to be accepted" (`services/api/src/figures.ts:216`, `services/api/src/figures.ts:386-387`).
- The claim is skipped, not blocked, so other work is still handed out. Test: `orchestration-demo.test.ts`, "lets B be released before A is accepted, but does not hand B's author run to a daemon".
- When the dependency is accepted, the run is handed out and the package moves to `in-work`, with A's accepted output as an input (`services/api/src/work.ts:1802`). Tests: `dependency-readiness.test.ts`, "is handed to a daemon, and moves to in-work, once the package it depends on is accepted"; `orchestration-demo.test.ts`, "hands B's author run to a daemon only after a person accepts A".

### Under a preset that releases on its own

Intake releases the drafts it just created, in one pass, under the project's policy (`services/api/src/work.ts:3908-3911`). The policy releases at intake when its release step is `auto`: the Light and Balanced presets (`services/api/src/signing-policy.ts:44-45`). Drafts already waiting start when such a policy is signed (`services/api/src/admin.ts:558-566`). So under Light or Balanced, A, B and C are all released as soon as intake writes them, with no person at release. The claim gate is the only thing that orders B after A. Under Light, a passed check is also accepted by the policy (`services/api/src/work.ts:4061-4062`), so a chain can pass from capture to accepted with no person if every check passes. Under Balanced a person still signs each accept with a passkey (`signing-policy.test.ts`, "under Balanced, still releases on its own but asks for a passkey to accept"), so B waits for that signature. Under Everything or with no policy, a person signs every release and accept.

This reading is from the code. The demonstration does not run under a policy, and no test runs a dependent package under one.

### Options for closing the gap

| Option | What it adds | Cost (my estimate, not measured) | Trust surface |
|---|---|---|---|
| **A. Show the wait.** Put "waits for A" on the package and in the runs list, from the same data the figure uses. | Visibility. No change to what is allowed. | Small to medium. Web and read-side API work. | None expected. A new field in a `spec/` contract would need the owner's yes. |
| **B. Gate a person's release.** Refuse a person's release while a dependency is not accepted. | A person cannot sign B early. Presets are not affected. | Medium. A new refusal and a decision on whether a person may override it. | Probably none: refusal codes are listed in `services/api/src/work.ts:125-126`, not in a trust-surface path. A new code in a `spec/` contract would be one. |
| **C. Hold the policy's own release.** Have `autoDecide` leave a dependent as a draft until what it depends on is accepted, then release it. | Under Light and Balanced, a dependent is released when ready, not at intake. | Medium. It needs a trigger when the dependency is accepted. | The signed policy says "release is auto"; whether delaying it changes what the owner signed is the owner's call. |
| **D. Leave as is.** Keep the claim-only gate and say so in the docs. | Nothing. | None beyond this page. | None. |

A and D can go together. B and C are the ones that change behaviour. The presets already provide "release without a person" and "accept without a person". What B and C would add beyond them is ordering at release, not autonomy.

## 3. What exists today, block by block

**Signing policy.** The owner signs one policy per project, or one default for the install, with a passkey (`services/api/src/signing-policy.ts:10-26`). Each preset sets four steps:

| Preset | release | accept | return | reject |
|---|---|---|---|---|
| Light | auto | auto | click | click |
| Balanced | auto | passkey | click | click |
| Everything | passkey | passkey | passkey | passkey |

(`services/api/src/signing-policy.ts:43-46`.) `auto` means Control Rod takes the step; `click` is a press with no passkey; `passkey` is a signed press. Return and reject can never be `auto` (`services/api/src/signing-policy.ts:36-41`). The form offers Balanced (`services/api/src/signing-policy.ts:57`), but nothing is stored until the owner signs, and with no policy every step is signed (`signing-policy.test.ts`, "defaults new projects to Balanced, which signs every accept, and signs every step with no policy at all"). A policy covers only routine work: not Nuclear-grade, not high-consequence, and only on the public and internal lanes (`services/api/src/signing-policy.ts:128-141`). Tests: "under Light, releases a routine card on its own and records the policy it relied on", "under Light, accepts a pass on its own", "under Everything, behaves as before", "does not cover high-consequence work", "does not cover a request the person marked Nuclear-grade, whatever the draft says", "never accepts a failed check on its own, and lets a person return it with a press".

**Task graph.** A package carries `depends_on`. The database refuses a dependency on a package that does not exist and a cycle (`dependency-readiness.test.ts`, "a dependency on a package that does not exist", "a dependency cycle, with no row written for the refused edge"). A draft edit refuses an unknown or self dependency with a 400 (`services/api/src/work.ts:1098-1105`). The table is built in `services/api/src/db/migrations/013-dependencies.ts`. Nothing walks the graph as a whole; the scheduling effects are the claim gate and, under a policy, release and accept at the times above.

**Ownership.** An author and its checker are different runtimes by rule. The kernel requires a pre-check from a different vendor family than the author's, unless the owner signs an override (`kernel/src/transition.rs:17-24`). The server picks the checker and never falls back to the author's own runtime on its own (`services/api/src/work.ts:935-946`), and holds the run with an `independent-runtime` reason if none is available (`services/api/src/work.ts:2170`). The demonstration names its own runtimes, so it does not show this rule.

**Retries.** A failed check sends the author round again, up to a fixed limit (`MAX_ROUNDS`, `services/api/src/work.ts:107`, used at `services/api/src/work.ts:4052`). A person can requeue a stopped run (`requeueRun`, `services/api/src/work.ts:2983`). Under Light the control plane also runs some failures again on its own; tests: "under Light, runs a check that failed without a verdict again once on its own, then stops for a person", "under Light, runs an author run again on its own when Control Rod stopped it to restart, each time". There is no retry policy for a graph as a whole.

**Budgets.** A budget limits use per organisation, project or agent. A hard cap is allowed only on minutes, the one unit Control Rod reserves before dispatch (`services/api/src/budgets.ts:84-92`). A run held by a budget shows it as a waiting cause (`services/api/src/budgets.ts:97`). No budget is set per graph.

**Human approval boundaries.** These come from the preset, as section 3 describes, and from refusals the demonstration pins through the real routes. With no policy set, in `orchestration-demo.test.ts`: an accept on a draft is refused, 409 `wrong-state` ("proposes all three: drafted by the intake run, not released, and no work starts"); an accept on a released package that has not yet run, and a second release, are refused, 409 `wrong-state` ("lets B be released before A is accepted, but does not hand B's author run to a daemon"); an accept after the author run and before the check has passed is refused, 409 `missing-pre-check` ("starts A only when a person releases it, and holds B while A waits to be accepted"); a daemon cannot decide, 403 ("stops a checked package at the person: C has passed its check, is not accepted and has no further run, until someone accepts"). Decisions are readable from `GET /packages/:id` in `decisions` (`services/api/src/work.ts:651-673`). Where the SCRAM gate, a spend limit or a disagreeing checker stops work, no preset removes the stop (ADR 0024 decision 7).

**Decomposition by the intake role.** The intake run returns drafts, and the control plane writes them as packages (`finishIntake`, `services/api/src/work.ts:3780`). Skill workflows already let the intake role propose several packages that name what blocks them in `depends_on` (`docs/patterns/skill-workflows.md:58`). In the demonstration the test supplies the intake output, so it shows what the control plane does with three drafts, not that a model decomposes well. It is my judgment, not a tested result, that a lead role needs no second mechanism: intake is that mechanism, and its drafts run under the project's preset.

**Criteria protection.** An author run cannot change its package's acceptance criteria or its signed body, whatever it sends back. Test: `dependency-readiness.test.ts`, "cannot change its acceptance criteria or its signed body, whatever it sends back". Author-run completion has no code path that writes package bodies; only intake does (`services/api/src/work.ts:3780`). An edit to a released package is refused (`services/api/src/work.ts:741`). The other side of the same finding: the criteria are written by the intake agent, and under Light or Balanced the package is released straight after (`services/api/src/work.ts:3911`), so no person has read them before work starts. That holds only for routine work (`services/api/src/signing-policy.ts:128-141`). A person reads them first under Everything, with no policy, or for Nuclear-grade and high-consequence work.

## 4. The three states, and where each is recorded

Control Rod keeps three states apart, per package. The demonstration pins them with no policy set (`orchestration-demo.test.ts`, all tests; walkthrough, "The three states").

| State | Meaning | Where it is recorded |
|---|---|---|
| **Proposed plan** | Drafted by a run or a person, not released. Status `draft`, no run, no decision. | The package row and its `depends_on` (`GET /packages/:id`). |
| **Authorised execution** | Released, by a person's signed decision or by a signed policy. Status `released`, then `in-work` and `in-verification`. | A `release` decision in `decisions` (`services/api/src/work.ts:651-673`). |
| **Verified outcome** | A passed check, then an accept, by a person or by a policy. Status `accepted`. | An `accept` decision, after a passed check. |

The two ways to authorise or accept are told apart in the stored decision (`services/api/src/work.ts:4290-4309`):

- **A person's signed decision:** `actor.kind` is `human`, `assertion` holds that person's passkey assertion, and there is no `signing_policy` field. `orchestration-demo.test.ts` asserts this for every decision in the final test.
- **A decision under a policy:** `signing_policy` is present and carries a copy of the policy (id, version, preset, steps, who signed it and when). When Control Rod took the step itself, `actor` is `system` with id `policy:<policy id>`. The assertion is the policy's own, so it is non-empty and is not the person's assertion for that package. A person's press under a policy also carries `signing_policy`. Tests: `signing-policy.test.ts`, "under Light, releases a routine card on its own and records the policy it relied on" and "under Light, accepts a pass on its own". To tell a person's passkey from a policy, read `actor.kind` and the presence of `signing_policy`, not whether `assertion` is empty.

A decision made by pressing with no passkey (the case where passkeys are deferred, `services/api/src/work.ts:4252`) stores an empty assertion. Today the three states are per package. There is no view of them for a whole graph.

## 5. Options, recommendation, and what would change it

### Options

| Option | What it is | Beyond what ships |
|---|---|---|
| **1. Keep the presets, name them as the answer** | The owner chooses how far work goes with the signing policy. The lead role is intake, and its drafts run under the preset. No graph executor. | Nothing new. The ADR and docs state it. |
| **2. Option 1 plus visibility** | Also show the wait on the package and the runs list (option A in section 2). | Small to medium work on the web and read side. |
| **3. Option 2 plus ordering at release** | Also hold a dependent back from release until its dependencies are accepted (B or C in section 2). | A change in `work.ts`, and a question about the signed policy's meaning. |
| **4. A lead agent that acts after intake** | An agent that re-plans, adds packages mid-project, or chooses the order of release. | Not built. Large. New write path for agent-written criteria that a preset could release unread. |

### Recommendation

Option 2, then decide option 3 on evidence.

The reasoning, from the code:
- Whether work proceeds without the owner is already the owner's choice, set with a signed passkey and shown on each decision. Presets cover the range ADR 0024 decision 7 describes. A new coordinator is not needed to give the owner that choice.
- The gap in section 2 is mostly a visibility problem. An early release does not bind B to an unaccepted A: B is handed A's output only at the claim, from A's accepted work (`services/api/src/work.ts:1802`). The claim gate holds B until then. What the person sees is "released" and "queued", which reads as ready. That is what option A fixes.
- Gating release (option 3) changes who can sign what and when, and under a policy it changes what a signed choice does. It should wait for evidence that early release causes a problem, such as a dependent's scope that should change once its dependency is accepted.
- Option 4 is a larger step than the presets, and its first risk is in section 3: criteria written by an agent and released unread. That is a question for the owner before any code.

What would change it:
- A case where a dependent's early release matters (its scope changes after the dependency lands). That argues for option 3.
- Evidence that owners using Light or Balanced do not read criteria they would want to read. That argues for a plan-approval stop before auto-release. ADR 0024 decision 7 lists "approving the plan" as a check-in point. I did not check how much of it is built.
- A measured case where the human steps are the bottleneck under Everything. That argues for a lighter preset, which already exists, not a new mechanism.
- Nothing in this document argues for option 4.

## 6. How an improvement over manual terminals would be measured

Nothing has been measured. This page claims no improvement. Below is a protocol the owner could run. The scripts do not exist yet.

**Reference project.** The three-package project from the demonstration: a survey (A), a scope of work that depends on it (B), and a safety note (C). The same text goes to both arms, with the same acceptance criteria.

**Runs.** Each arm is run a number of times chosen by the owner before starting. This page does not assert a number.

**Arms.**
1. **Control Rod, one preset.** The owner picks which preset (Everything, Balanced or Light). Running more than one preset gives more than one Control Rod arm.
2. **Manual.** The person runs the same agents in separate terminals, copies output from one to the next and decides when each deliverable meets the criteria.

**What is recorded for each Control Rod run, and where it is read.**
- Decisions by a person, counted separately from decisions under a policy: rows in the `decisions` table (`services/api/src/db/schema.ts:95-102`), split on `body->'actor'->>'kind'` (`human` or `system`). A press under a policy is `human` with a `signing_policy` field, so it is counted from that field (section 4).
- Prompts typed to Control Rod: one row per request in `captures` (`services/api/src/db/schema.ts:28-32`). Further prompts, such as answers to an agent's question, are logged by the person, since no table is claimed here to hold them.
- Wall time from capture to the last accept: `captures.created_at` of the first request to `decisions.created_at` of the last `accept` for the three packages.

**What is recorded for the manual arm.** The person keeps a log while working: the start time, each terminal opened, each prompt typed, each time output was moved by hand, and the time each deliverable was judged to meet its criteria. Wall time runs from the first prompt to the last of those times. Terminals and prompts are counted from the log, by a script that reads it.

**Threshold.** What counts as an improvement (for example, fewer person actions at the same wall time, or the same actions in less time) is the owner's to set before any run. This page does not set it.

**Quality.** Both arms are judged against the same acceptance criteria. Nothing here measures how well a model does the work.

The existing seven-run stress test (`daemon/internal/runner/stress_concurrent_test.go`) shows concurrent runs. It does not compare against manual work.

## 7. Proposed ADR text (for the owner to adopt)

This section is a proposal. It is not an ADR, and no file has been added under `docs/adr/`. The number is the owner's to choose. The ADR proposed for issue #128 (outside workspaces) is in an open pull request and may take the next number.

Nothing below reverses shipped behaviour. Each line either records what the code does or leaves a question open.

> **ADR NNNN: How far work proceeds without a person is the owner's choice**
>
> - Status: Proposed
> - Relates to: ADR 0024 (council first, decision 7), ADR 0023 (role casting)
>
> **Context.** Issue #126 asks whether Control Rod is a visual manager of many sessions or a coordinator that delegates on its own. The signing policy already lets the owner choose, per project, which steps a person signs (Light, Balanced, Everything, or a custom set). Under Light and Balanced a routine package is released by the policy, and under Light a passed check is accepted by it. Control Rod has no executor for a graph of packages. Ordering comes from one gate: a daemon's claim of an author run waits until the packages it depends on are accepted.
>
> **Decision.**
> 1. The signing policy is how the owner decides how far work goes without a person. No separate coordinator is built for that purpose.
> 2. A lead role may propose a decomposition. Today that is the intake role, which drafts packages that name what blocks them in `depends_on`. Its drafts follow the project's signing policy like any draft.
> 3. A daemon cannot decide. A release or accept is a person's signed decision or a decision under a signed policy, and the stored decision says which (`actor`, `signing_policy`).
> 4. An author run cannot change its package's acceptance criteria or its signed body.
> 5. Three states are kept apart: proposed plan (a draft), authorised execution (a release, by a person or by a policy) and verified outcome (a passed check, then an accept, by a person or by a policy).
> 6. Open, decided separately: whether release, by a person or by a policy, should wait for a package's dependencies to be accepted; whether criteria written by intake should stop for a person before an automatic release; and how a dependency wait is shown.
>
> **Consequences.** No new scheduler. Showing the wait is a read-side change. Gating release would change `services/api/src/work.ts` and, for a policy's release, what a signed choice does, so it needs the owner's decision first. An agent that acts after intake is not covered by this decision.
>
> **Alternatives considered.** A separate autonomous coordinator: not recommended now, because presets already provide the choice and a new write path for agent-written criteria would need its own review. Gating release on dependencies: not decided here.

## 8. Relation to other decisions

- **ADR 0024.** This page works inside it. Decision 7's check-in points and presets are what the signing policy ships. The kernel sentence in decision 7 is about skipping acceptance, and it is not applied to release here.
- **ADR 0023.** Role casting is unchanged. Check roles do not fail over.
- **The ADR proposed for issue #128 (outside workspaces).** It is proposed, in an open pull request, and is not on this branch. This page does not depend on it. A package that depends on work in another workspace would need its own answer, which this page does not give.

## 9. What this page does not show

- No measurement. See section 6.
- No test of a dependent package under a signing policy.
- No graph of more than a few packages, several daemons, restarts or races. The demonstration is one API and one pretend daemon (walkthrough, "What it does not show").
- No model ran in the demonstration, and the intake output is supplied by the test.
