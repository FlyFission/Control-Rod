# Walkthrough: a three-package project with dependencies and human checkpoints

This page walks through one automated test that runs a small project from start to finish. The test is `services/api/test/orchestration-demo.test.ts`. It shows what Control Rod does today with a package that depends on another, and where a person has to act. It changes no product behaviour.

The project has three packages:

- **A**, a survey.
- **B**, a scope of work that depends on A.
- **C**, a safety note that depends on nothing.

## The three states

The API's answers tell three states apart:

- **Proposed:** drafted, not released. Status `draft`, no run, no signed decision.
- **Authorised:** a person signed the release. Status `released` (later `in-work`, `in-verification`), with a signed release decision.
- **Verified:** checked and accepted. Status `accepted`, with a signed release and a signed accept.

## Step by step

Each step is a test, named below in the order they run.

1. **"proposes all three: drafted by the intake run, not released, and no work starts."** A capture is posted and the intake run hands back three drafts. All three are proposed. The office asks only for three releases. A daemon that offers every runtime is handed nothing. This is the first human checkpoint: no work starts until a person releases a package.
2. **"lets B be released before A is accepted, but does not hand B's author run to a daemon."** A person signs the release of B and C. A is still proposed. Release does not look at dependencies, so B is authorised before A is accepted. B's author run is queued, but the daemon's claim skips it and is handed C instead. B still reads `released` and its run still reads `queued`. Only the office figures say that B waits for A.
3. **"stops a checked package at the person: C has passed its check, ..."** C's author run completes and a second runtime's check passes. C is then in verification, not accepted, and no further run is handed out. A daemon cannot decide. A person signs the accept, and C is verified.
4. **"starts A only when a person releases it, and holds B while A waits to be accepted."** A, B and C are now in three different states at once: proposed, authorised and verified. A person releases A. A's author run and check run. A then waits in verification. B is still held.
5. **"hands B's author run to a daemon only after a person accepts A."** A person signs the accept of A. Only then is B's author run handed out, with A's accepted output as an input, and B moves to `in-work`.
6. **"stops B at its own check and person, and ends with all three packages accepted, ..."** B is checked, waits for a person, and is accepted. All three packages end with a signed release and a signed accept.

The order the system allows, in plain words: B may be released (authorised) before A is accepted, but B's author run is not handed out until A is accepted.

## Real routes and stubs

Real routes: the capture, the intake run's drafts, every daemon call (claim, log, complete), the check run, the passkey-signed release and accept decisions, and the reads that show state (`/packages`, `/packages/:id`, `/office`, `/office/figures`).

Stubbed:

- The passkey is the test harness's virtual authenticator. The signing and checking code is real.
- The runtimes are made-up names. No model runs. The test supplies each run's output and each check's outcome.

## What it does not show

- **No autonomous scheduling.** Nothing decides what to release or in what order. A person releases each package, and the only automatic step is that a daemon's claim skips an author run whose dependencies are not accepted.
- **One process.** One API and one pretend daemon in one test. It does not show several daemons, restarts or races.
- **Stub runtimes.** It says nothing about how well a model does the work or the check.
- **Gates beyond the claim.** The dependency table gates only the daemon's claim of an author run. It does not stop release, queueing or acceptance of the dependent, and it is not rechecked once the run is claimed. The tests in `services/api/test/dependency-readiness.test.ts` pin that.
