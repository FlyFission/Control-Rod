# Walkthrough: a three-package project with dependencies and human checkpoints

This page walks through one automated test that runs a small project from start to finish. The test is `services/api/test/orchestration-demo.test.ts`. It shows what Control Rod does today with a package that depends on another, and where a person has to act. It changes no product behaviour.

The project has three packages:

- **A**, a survey.
- **B**, a scope of work that depends on A.
- **C**, a safety note that depends on nothing.

## No signing policy is set

The demonstration runs with passkeys on (the test harness turns them on, `services/api/test/harness.ts:38`) and with no signing policy on the project, so a person signs every release and every accept with a passkey, and the stored decisions show a human actor and no `signing_policy` field. A default install has passkeys off (`services/api/src/passkeys.ts:8-10`). There, a step that asks for a passkey is a press by the signed-in person with an empty assertion, and no passkey is checked. Under the Light and Balanced presets, some of these steps are taken by the policy instead: release at intake under both, and accept of a passed check under Light. The demonstration does not show that. The tests that pin it are in `services/api/test/signing-policy.test.ts`, for example "under Light, releases a routine card on its own and records the policy it relied on", "under Light, accepts a pass on its own" and "under Balanced, still releases on its own but asks for a passkey to accept". No test runs a dependent package under a policy.

## The three states

The API's answers tell three states apart. The package's status comes from `GET /packages` and `GET /packages/:id`. Its signed decisions come from the `decisions` list in `GET /packages/:id`, which shows each decision's kind, who signed it (a human), its revision and its passkey assertion.

- **Proposed:** drafted, not released. Status `draft`, no run, no decision.
- **Authorised:** a person signed the release. Status `released` (later `in-work`, `in-verification`), with a release decision.
- **Verified:** checked and accepted. Status `accepted`, with a release decision and an accept decision.

## Step by step

Each step is a test, named below in the order they run.

1. **"proposes all three: drafted by the intake run, not released, and no work starts."** A capture is posted and the intake run hands back three drafts. All three are proposed. The whole office list is three release requests and nothing else. A person's accept of A is refused, because A is still a draft (409 `wrong-state`). A daemon that offers every runtime is handed nothing. This is the first human checkpoint: no work starts until a person releases a package.
2. **"lets B be released before A is accepted, but does not hand B's author run to a daemon."** A person signs the release of B and C. A is still proposed. Release does not look at dependencies, so B is authorised before A is accepted. B's author run is queued, but the daemon's claim skips it and is handed C instead. A person's accept of B is refused (409 `wrong-state`), because B has not run, and so is a second release of B. B's status and decisions do not change. B still reads `released` and its run still reads `queued`. Only the office figures say that B waits for A.
3. **"stops a checked package at the person: C has passed its check, ..."** C's author run completes and a second runtime's check passes. C is then in verification, not accepted, and no further run is handed out. A daemon's attempt to decide is refused (403). A person signs the accept, and C is verified.
4. **"starts A only when a person releases it, and holds B while A waits to be accepted."** A, B and C are now in three different states at once: proposed, authorised and verified. A person releases A. A's author run completes. Before its check has passed, a person's accept of A is refused (409 `missing-pre-check`) and so is a release (409 `wrong-state`). The check then passes, and A waits in verification. B is still held.
5. **"hands B's author run to a daemon only after a person accepts A."** A person signs the accept of A. Only then is B's author run handed out, with A's accepted output as an input, and B moves to `in-work`.
6. **"stops B at its own check and person, and ends with all three packages accepted, ..."** B is checked, waits for a person, and is accepted. All three packages end with a release decision and an accept decision.

The order the system allows, in plain words: B may be released (authorised) before A is accepted, but B's author run is not handed out until A is accepted.

## Real routes and stubs

Real routes: the capture, the intake run's drafts, every daemon call (claim, log, complete), the check run, the passkey-signed release and accept decisions, and the reads that show state (`/packages`, `/packages/:id`, `/office`, `/office/figures`).

Stubbed:

- The passkey is the test harness's virtual authenticator. The signing and checking code is real.
- A refused decision is a real route's answer: the test asks the same options and decision routes a person uses, and re-reads the package to show that nothing changed.
- The runtimes are made-up names. No model runs. The test supplies each run's output and each check's outcome.

## What it does not show

- **No policy.** With no signing policy set, nothing decides what to release or in what order. A person releases each package, and the only automatic step is that a daemon's claim skips an author run whose dependencies are not accepted. With a signing policy, release and accept can also be taken by the policy (see above).
- **One process.** One API and one pretend daemon in one test. It does not show several daemons, restarts or races.
- **Stub runtimes.** It says nothing about how well a model does the work or the check.
- **Gates beyond the claim.** The dependency table gates only the daemon's claim of an author run. It does not stop release or queueing of the dependent, and it is not rechecked once the run is claimed. The accept route has no dependency check of its own. The order is kept indirectly: accepted is final, and a package's accept needs a passed check, which needs an author run, which the claim gate hands out only after the dependency is accepted. `services/api/test/dependency-readiness.test.ts` pins these. Its accept test reaches the state (a dependency that is not accepted, a dependent in verification) by direct SQL, which real routes do not allow, so it shows only that the accept route does not read the dependency table.
