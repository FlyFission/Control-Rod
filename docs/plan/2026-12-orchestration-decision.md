# Orchestration: a decision for the owner (issue #126)

- Status: proposed, for the owner's decision. Nothing here is decided.
- Date: 2026-12-07 (revised after review the same day)
- Issue: #126, "Evaluate orchestration, task decomposition and dependency scheduling"
- Evidence: `services/api/test/dependency-readiness.test.ts`, `services/api/test/orchestration-demo.test.ts`, `services/api/test/signing-policy.test.ts`, and the [walkthrough](../orchestration-walkthrough.md)

## Summary

- The product already lets the owner choose how far work goes without them. A signed signing policy has three presets. Under two of them (Light and Balanced) a routine package is released with no person at that step, and under Light a passed check is accepted the same way (`services/api/src/signing-policy.ts:43-46`).
- So the open question is narrower than "visual manager or autonomous coordinator". It is: may a lead role propose a decomposition that then runs under the chosen preset, should release wait for dependencies, and how is the wait shown.
- A package's dependencies hold back one step only: a daemon's claim of a queued author run. They do not hold back release or queueing, and the accept route has no dependency check of its own. Acceptance is ordered only indirectly, by the claim gate plus the finality of `accepted`. Under a preset that releases on its own, a dependent package is released at intake with no person at that step, and the claim gate is the only thing that orders it after what it depends on.
- Under a preset that releases automatically, criteria drafted by the intake agent go to work with no person reading them first. An author run cannot change them afterwards.
- Passkeys are off in a default install (`services/api/src/passkeys.ts:8-10`). A step that asks for a passkey is then a press by the signed-in person, with an empty assertion. Sections 3 and 4 say what that changes.
- Recommendation: record the shipped behaviour, show the wait on the package, and leave release ungated for now (section 5). No improvement over manual terminals has been measured.

## 1. The question

The issue asks whether Control Rod is a visual manager of many sessions or a coordinator that delegates on its own. ADR 0024 decision 7 says:

> 7. **You choose where you come in.** Each project has check-in points along a card's path, and the person picks which ones stop for them: approving the plan, release, after the author, after the check, before merge, and after a fall-back. A few presets cover most people, from "the plan only" to "every step", and a card can override its project's setting when it is created. Some stops cannot be turned off: SCRAM, a tripped interlock or spend limit, and a checker that disagrees with the author. Today's behaviour (a passkey to release and to accept) is the default preset. A preset that skips acceptance needs a standing acceptance signed at planning, which is a kernel change and needs the owner's signature. [The rest of decision 7 is cut here. It says the choice must stay light for the person: one question at project creation, "When should we check with you?", with three answers (at the start, at the start and before merge, at every step) and the middle one preselected, the individual check-in points behind Advanced, and a one-control override on a card.]

The ADR describes a range, from "the plan only" to "every step". The shipped presets cover part of it (section 3): Light has no stop at the start, and plan approval is not built (`docs/superpowers/specs/2026-11-18-plan-approval-design.md` is marked "proposed, for owner review. No product code."). A separate setting, "When should we check with you?", with the ADR's three answers and a default of `start-and-merge`, exists (`services/api/src/setup.ts:25`, `services/api/src/setup.ts:42`) and is shown in `apps/web/src/pages/AgentsRoster.tsx` and `apps/web/src/pages/Workflow.tsx`. Nothing in the decision path of `services/api/src/work.ts` reads it. It does not say whether a lead role may propose a decomposition that runs under a preset. The code has since gone further than the ADR's "default preset" sentence: signing policies exist and are described in section 3.

The kernel part of that sentence is about skipping acceptance. This page does not apply it to release. The kernel already lets a system actor release and accept under a signed policy (`kernel/src/transition.rs:6-13`).

## 2. A gap between "depends on" and what the system does

A person who writes "B depends on A" will expect that B cannot be signed, released or started until A is accepted. The system does something narrower. This is a gap between that expectation and the behaviour. It is not offered here as a defect the owner must fix.

### What a dependency holds back today

One step: a daemon's claim of a queued author run on a package whose status is `released`. The claim skips that run until every package it depends on has a latest revision that is `accepted` (`services/api/src/work.ts:2082-2085`, reader `dependenciesReady` at `services/api/src/work.ts:1088-1095`). The run stays `queued`, with no hold, no waiting reason and no event.

### What it does not hold back, and what each test pins

- **Release by a person.** The decision path (`services/api/src/work.ts:4290-4337`) never calls `dependenciesReady`. Pinned: `dependency-readiness.test.ts`, "can be released and its author run queued, because release and queueing do not look at dependencies".
- **Queueing.** A release queues the author run with no dependency check (`services/api/src/work.ts:4337`, `queueRun` at `services/api/src/work.ts:782`). Pinned by the same test.
- **Acceptance.** The accept route has no dependency check of its own. Order is kept indirectly: accepted and closed are final (`kernel/src/transition.rs:29`), and a package's accept needs a passed check, which needs an author run, which the claim gate hands out only after the dependency is accepted. Through real routes, a dependent therefore cannot reach acceptance before its dependency. The tests pin only that the route does not read the dependency table, and both reach their state by a shortcut. `dependency-readiness.test.ts`, "lets a package be accepted through the API while the package it depends on is not accepted": A's state was set by direct SQL in earlier tests (to `accepted` and back to `released`), then B's check passed and a person's accept returned 201. And "(kernel level only, not through the API route) lets the kernel allow an accept with no dependency information at all: the request has no field for it".
- **After the claim.** Once the run is claimed, the package is `in-work` and dependencies are not read again. Pinned: "does not look at dependencies again after the claim: its in-work author run still logs and completes when the package it depends on is no longer accepted".
- **Release by a policy.** Read from the code, not pinned by any test. A release made by a policy goes through the same decision function (`services/api/src/work.ts:4201-4229`), which does not call `dependenciesReady`. No test combines a dependency with a signing policy.

### How it looks to a person

- The dependent package reads `released`, and its run reads `queued`, with no waiting reason. Test: `dependency-readiness.test.ts`, "shows as a waiting figure that names the package it waits for, while its status and run both read released and queued".
- Only `/office/figures` says what it waits for: "Author run waits for WP-DEP-A to be accepted" (`services/api/src/figures.ts:216`, `services/api/src/figures.ts:386-387`).
- The claim is skipped, not blocked, so other work is still handed out. Test: `orchestration-demo.test.ts`, "lets B be released before A is accepted, but does not hand B's author run to a daemon".
- When the dependency is accepted, the run is handed out and the package moves to `in-work`, with A's accepted output as an input (`services/api/src/work.ts:1802`). Tests: `dependency-readiness.test.ts`, "is handed to a daemon, and moves to in-work, once the package it depends on is accepted"; `orchestration-demo.test.ts`, "hands B's author run to a daemon only after a person accepts A".

### Under a preset that releases on its own

Intake releases the drafts it just created, in one pass, under the project's policy (`services/api/src/work.ts:3908-3911`). The policy releases at intake when its release step is `auto`: the Light and Balanced presets (`services/api/src/signing-policy.ts:44-45`). Drafts already waiting start when a project's policy is signed (`services/api/src/admin.ts:558-566`). Signing the install-wide default policy does not start them (`services/api/src/admin.ts:572-595`). So under Light or Balanced, A, B and C are all released as soon as intake writes them, with no person at release. The claim gate is the only thing that orders B after A. Under Light, a passed check is also accepted by the policy (`services/api/src/work.ts:4061-4062`), so a chain can pass from capture to accepted with no person if every check passes. If the owner has picked the author's own agent as checker, that holds even when the author's vendor checks its own work (see Ownership in section 3). Under Balanced a person still has to take each accept: with passkeys on, a passkey (`signing-policy.test.ts`, "under Balanced, still releases on its own but asks for a passkey to accept"); with passkeys off, a press. B waits for that. Under Everything or with no policy, a person takes every release and accept, by passkey or, with passkeys off, by press.

This reading is from the code. The demonstration does not run under a policy, and no test runs a dependent package under one.

### Options for closing the gap

| Option | What it adds | Cost (my estimate, not measured) | Trust surface |
|---|---|---|---|
| **A. Show the wait.** Put "waits for A" on the package and in the runs list, from the same data the figure uses. | Visibility. No change to what is allowed. | Small to medium. Web and read-side API work. | None expected. A new field in a `spec/` contract would need the owner's yes. |
| **B. Gate a person's release.** Refuse a person's release while a dependency is not accepted. | A person cannot sign B early. Presets are not affected. | Medium. A new refusal and a decision on whether a person may override it. | Probably none for the refusal itself: the decision function raises its own refusals in `services/api/src/work.ts` (for example `services/api/src/work.ts:4253`), which is not a trust-surface path. A new reason code in a `spec/` contract or the kernel would be one. |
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

(`services/api/src/signing-policy.ts:43-46`.) `auto` means Control Rod takes the step; `click` is a press with no passkey; `passkey` is a press that asks for a passkey, when passkeys are on. Passkeys are on only when `CONTROLROD_PASSKEYS=on` (`services/api/src/passkeys.ts:8-10`); the test harness sets it (`services/api/test/harness.ts:38`), a default install does not. With passkeys off, a `passkey` step is a press by the signed-in person with an empty assertion (`services/api/src/work.ts:4252`, `services/api/src/work.ts:4297`), and the person, their authority and the version they saw are still checked. Return and reject can never be `auto` (`services/api/src/signing-policy.ts:36-41`). The form offers Balanced (`services/api/src/signing-policy.ts:57`), but nothing is stored until the owner signs, and with no policy every step is a `passkey` step (`signing-policy.test.ts`, "defaults new projects to Balanced, which signs every accept, and signs every step with no policy at all"). A policy covers only routine work: not Nuclear-grade, not high-consequence, and only on the public and internal lanes (`services/api/src/signing-policy.ts:128-141`). Tests: "under Light, releases a routine card on its own and records the policy it relied on", "under Light, accepts a pass on its own", "under Everything, behaves as before", "does not cover high-consequence work", "does not cover a request the person marked Nuclear-grade, whatever the draft says", "never accepts a failed check on its own, and lets a person return it with a press".

**Task graph.** A package carries `depends_on`. The database refuses a dependency on a package that does not exist and a cycle (`dependency-readiness.test.ts`, "a dependency on a package that does not exist", "a dependency cycle, with no row written for the refused edge"). A draft edit refuses an unknown or self dependency with a 400 (`services/api/src/work.ts:1098-1105`). The table is built in `services/api/src/db/migrations/013-dependencies.ts`. Nothing walks the graph as a whole; the scheduling effects are the claim gate and, under a policy, release and accept at the times above.

**Ownership.** An author and its checker are different runtimes by rule. The kernel requires a pre-check from a different vendor family than the author's, unless the owner signs an override (`kernel/src/transition.rs:17-24`). The server picks the checker and never falls back to the author's own runtime on its own (`services/api/src/work.ts:935-946`), and holds the run with an `independent-runtime` reason if none is available (`services/api/src/work.ts:2170`). The demonstration names its own runtimes, so it does not show this rule. One exception ships: when the owner picks the author's own agent as checker, and the project's own signed policy releases on its own (Light or Balanced), that agent may check its own vendor's work, for routine work that is not high-consequence (`services/api/src/work.ts:938-942`, `services/api/src/work.ts:3062-3073`). The record then shows `owner_override_verified` and `shared_runtime_policy` (`services/api/src/work.ts:3970`, `services/api/src/work.ts:4033`, `services/api/src/work.ts:4050`). The install-wide default policy does not allow this. Under Light a package can be released, checked by the author's own vendor and accepted with no person at any step. Test: `signing-policy.test.ts`, "under Light, lets Claude check Claude's work when the owner picked it, and the record says the runtime was shared".

**Retries.** A failed check sends the author round again, up to a fixed limit (`MAX_ROUNDS`, `services/api/src/work.ts:107`, used at `services/api/src/work.ts:4052`). A person can requeue a stopped run (`requeueRun`, `services/api/src/work.ts:2983`). Whenever a policy releases on its own (Light or Balanced), the control plane also runs some failures again on its own (`services/api/src/work.ts:3117`); tests, all under Light: "under Light, runs a check that failed without a verdict again once on its own, then stops for a person", "under Light, runs an author run again on its own when Control Rod stopped it to restart, each time". There is no retry policy for a graph as a whole.

**Budgets.** A budget limits use per organisation, project or agent. A hard cap is allowed only on minutes, the one unit Control Rod reserves before dispatch (`services/api/src/budgets.ts:84-92`). A run held by a budget shows it as a waiting cause (`services/api/src/budgets.ts:97`). No budget is set per graph.

**Human approval boundaries.** These come from the preset, as section 3 describes, and from refusals the demonstration pins through the real routes. With no policy set, in `orchestration-demo.test.ts`: an accept on a draft is refused, 409 `wrong-state` ("proposes all three: drafted by the intake run, not released, and no work starts"); an accept on a released package that has not yet run, and a second release, are refused, 409 `wrong-state` ("lets B be released before A is accepted, but does not hand B's author run to a daemon"); an accept after the author run and before the check has passed is refused, 409 `missing-pre-check` ("starts A only when a person releases it, and holds B while A waits to be accepted"); a daemon cannot decide, 403 ("stops a checked package at the person: C has passed its check, is not accepted and has no further run, until someone accepts"). Decisions are readable from `GET /packages/:id` in `decisions` (`services/api/src/work.ts:651-673`). An agent can also stop a run to ask a question mid-run. The question goes to the person (`services/api/src/inbox.ts:137-139`), who answers through a route (`services/api/src/app.ts:911-914`), the answer is recorded and the next author run starts with it (`services/api/src/work.ts:2961-2981`). Where the SCRAM gate, a spend limit or a disagreeing checker stops work, no preset removes the stop (ADR 0024 decision 7). Two more things shape execution without a person: subscription usage limits hold an agent until its limit resets (`services/api/src/work.ts:2025-2030`, waiting cause `usage-limit` at `services/api/src/work.ts:414`), and queued runs are claimed first queued, first served (`services/api/src/work.ts:2041-2042`).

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

- **A person's decision with a passkey (passkeys on):** `actor.kind` is `human`, `assertion` holds that person's passkey assertion, and there is no `signing_policy` field. `orchestration-demo.test.ts` asserts this for every decision in the final test, with passkeys on.
- **A person's press (passkeys off, the default install):** `actor.kind` is `human`, `assertion` is empty (all four fields empty strings), and there is no `signing_policy` field. This is what a `passkey` step stores in a default install, whether the step comes from no policy, from Everything, or from the accept under Balanced. The person, their authority and the version they saw are still checked, and the decision is recorded, but no passkey signed it.
- **A decision under a policy:** `signing_policy` is present and carries a copy of the policy (id, version, preset, steps, who signed it and when). When Control Rod took the step itself, `actor` is `system` with id `policy:<policy id>`. The assertion is the policy's own, so it is non-empty and is not the person's assertion for that package. A person's press under a policy also carries `signing_policy`. Tests: `signing-policy.test.ts`, "under Light, releases a routine card on its own and records the policy it relied on" and "under Light, accepts a pass on its own". To tell a person's passkey from a policy, read `actor.kind` and the presence of `signing_policy`, not whether `assertion` is empty.

The press case is the default install, not an edge case (`services/api/src/work.ts:4252`, `services/api/src/work.ts:4297`). The risk record for the change that deferred passkeys says what gets weaker: "an agent that can read `~/.controlrod/cli.token`, or drive the owner's signed-in browser, can now accept work, including its own" (`.nuclear/changes/passkeys-where-they-protect/risk.md:12`). That bears on "preserve human sign-off": in a default install, the sign-off is the signed-in person's press, and what stops an agent from making that press is the protection of the token and the browser, not a passkey. Whether a press is enough is the owner's question, and this page does not answer it. Today the three states are per package. There is no view of them for a whole graph.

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
- Whether work proceeds without the owner is already the owner's choice, set in a signed policy and shown on each decision. The presets cover part of the range ADR 0024 decision 7 describes (they have no stop at the start, and plan approval is not built), which is a gap to close in the presets or in plan approval, not a reason for a new coordinator.
- The gap in section 2 is mostly a visibility problem. An early release does not bind B to an unaccepted A: B is handed A's output only at the claim, from A's accepted work (`services/api/src/work.ts:1802`). The claim gate holds B until then. What the person sees is "released" and "queued", which reads as ready. That is what option A fixes. Under Light the claim gate is also the only thing between a dependent and a chain that runs to acceptance with no person, including a check by the author's own vendor if the owner picked it (section 3, Ownership). Option 3 would not change that: it orders release, not the checker. The owner who chooses Light has chosen that, and the document records it.
- Gating release (option 3) changes who can sign what and when, and under a policy it changes what a signed choice does. It should wait for evidence that early release causes a problem, such as a dependent's scope that should change once its dependency is accepted.
- Option 4 is a larger step than the presets, and its first risk is in section 3: criteria written by an agent and released unread. That is a question for the owner before any code.

What would change it:
- A case where a dependent's early release matters (its scope changes after the dependency lands). That argues for option 3.
- Evidence that owners using Light or Balanced do not read criteria they would want to read. That argues for a plan-approval stop before auto-release. ADR 0024 decision 7 lists "approving the plan" as a check-in point. It is not built: the design is marked proposed, with no product code (`docs/superpowers/specs/2026-11-18-plan-approval-design.md`).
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
- Decisions by a person, counted separately from decisions under a policy: rows in the `decisions` table (`services/api/src/db/schema.ts:95-102`), split on `body->'actor'->>'kind'` (`human` or `system`). A person's press under a policy is `human` with a `signing_policy` field and is counted as a person's action, in the person bucket, with the field kept so it can be split out. In a default install a press with an empty assertion is also a person's action, and the count should say whether passkeys were on.
- Prompts typed to Control Rod: one row per request in `captures` (`services/api/src/db/schema.ts:28-32`). Answers to an agent's question are recorded as `package.answer` events (`services/api/src/work.ts:2977`) in the `events` table (`services/api/src/db/schema.ts:104-109`), and are counted from there. Any other prompt, such as one typed into a terminal outside Control Rod, is logged by the person.
- Wall time from capture to the last accept: `captures.created_at` of the first request to `decisions.created_at` of the last `accept` for the three packages.

**What is recorded for the manual arm.** The person keeps a log while working: the start time, each terminal opened, each prompt typed, each time output was moved by hand, and the time each deliverable was judged to meet its criteria. Wall time runs from the first prompt to the last of those times. Terminals and prompts are counted from the log, by a script that reads it.

**Threshold.** What counts as an improvement (for example, fewer person actions at the same wall time, or the same actions in less time) is the owner's to set before any run. This page does not set it.

**Quality.** Both arms are judged against the same acceptance criteria. Nothing here measures how well a model does the work.

The existing seven-run stress test (`daemon/internal/runner/stress_concurrent_test.go`) shows concurrent runs. It does not compare against manual work.

## 7. Proposed ADR text (for the owner to adopt)

This section is a proposal. It is not an ADR, and no file has been added under `docs/adr/`. The number is the owner's to choose. The ADR proposed for issue #128 (outside workspaces) is in an open pull request and may take the next number.

Nothing below reverses shipped behaviour. Each line either records what the code does or leaves a question open. In a default install passkeys are off, so a person's step is a press, not a passkey signature (section 4).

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
> 3. A daemon cannot decide. A release or accept is a decision by a person (with a passkey when passkeys are on, otherwise a press by the signed-in person) or a decision under a signed policy, and the stored decision says which (`actor`, `assertion`, `signing_policy`). Whether a press is enough sign-off is left open.
> 4. An author run cannot change its package's acceptance criteria or its signed body.
> 5. Three states are kept apart: proposed plan (a draft), authorised execution (a release, by a person or by a policy) and verified outcome (a passed check, then an accept, by a person or by a policy).
> 6. Open, decided separately: whether release, by a person or by a policy, should wait for a package's dependencies to be accepted; whether criteria written by intake should stop for a person before an automatic release; whether a press is enough where a passkey step is asked for; whether the owner's choice of the author's own agent as checker should be allowed under a policy that releases on its own; and how a dependency wait is shown.
>
> **Consequences.** No new scheduler. Showing the wait is a read-side change. Gating release would change `services/api/src/work.ts` and, for a policy's release, what a signed choice does, so it needs the owner's decision first. An agent that acts after intake is not covered by this decision.
>
> **Alternatives considered.** A separate autonomous coordinator: not recommended now, because presets already provide the choice and a new write path for agent-written criteria would need its own review. Gating release on dependencies: not decided here.

## 8. Relation to other decisions

- **ADR 0024.** This page works inside it. The signing policy ships part of decision 7's presets; plan approval and the "When should we check with you?" setting are not wired to the decision path (section 1). The kernel sentence in decision 7 is about skipping acceptance, and it is not applied to release here.
- **ADR 0023.** Role casting is unchanged. Check roles do not fail over.
- **The ADR proposed for issue #128 (outside workspaces).** It is proposed, in an open pull request, and is not on this branch. This page does not depend on it. A package that depends on work in another workspace would need its own answer, which this page does not give.

## 9. What this page does not show

- No measurement. See section 6.
- No test of a dependent package under a signing policy.
- No graph of more than a few packages, several daemons, restarts or races. The demonstration is one API and one pretend daemon (walkthrough, "What it does not show").
- No model ran in the demonstration, and the intake output is supplied by the test.
