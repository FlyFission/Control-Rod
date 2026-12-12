# Basis: the project's tests run before the model check

**Change slug:** `machine-gate`
**Related risk record:** `risk.md`
**Owner:** Ben Huffer
**Date:** 2026-12-11
**Status:** Built (issue #469). Merging waits on the owner's sign-off, recorded in [ship](ship.md).

## Mission / need

Issue #469: a checker passed a card whose tests nobody ran. The checker gets the deliverables and no repository (`packs/software/roles/software-pre-check.md` step 2), and a "Not checkable here" note does not stop a pass, so on 2026-12-11 a real card (Claude author, Grok checker) was accepted with its tests never run. Whether a command exits 0 has one right answer, and AGENTS.md rule 5 asks for values from tools with recorded inputs, outputs and digests, not from a model's say-so.

The record was first written on 2026-11-23 as a proposal with three owner questions (plan `paths`, plan `command` fields, a kernel floor). The owner's decision below answers it in a smaller form: no plan fields, the command comes from the checkout.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Build the test gate for #469. | "After the author finishes, Control Rod runs the tests outside the agent and shows the result on the card. A card whose tests didn't run or failed can't pass. Merges with your sign-off." | 2026-12-11, decision card in the owner's project thread, option "Yes, build it" (18:59:38Z) | Failed tests send the work back to the author as a counted round (the existing three-round rule), with no check spent. Tests that did not run let the check run but cap its outcome, so the card waits on the person instead of Ready to accept. Merging needs the owner's recorded yes. | Plan-declared commands and scope paths (the 2026-11-23 proposal); a kernel floor for the refusal. |
| D2 | Run the tests in the author's sandbox, network off, not raw on the host. | none: authoring agent's choice, open to the owner | 2026-12-11, the owner's lead in the same thread | The tests execute code an agent wrote, so they run in the command fence Control Rod already uses for author commands (Seatbelt on macOS, bubblewrap on Linux) under the run's own sandbox policy. | Running tests with network. |
| D3 | When the project turned checkout setup off, the tests are reported as not run. | none: authoring agent's choice, open to the owner | 2026-12-11, this build | Setup off means no packages were installed; running anyway would spend author rounds on missing packages. The card says why and waits on the person. | Running tests when setup is off. |

## Design

- **Daemon** (`daemon/internal/runner/tests_gate*.go`, hook in `daemon.go` `execute`). After a successful author run in a checkout under a sandbox, and unless the author stopped to ask a question, the daemon picks one test command from the checkout's top level (package.json `test` script with `pnpm`/`bun run`/`npm` by lockfile; else `go test ./...`; else `cargo test --offline`; else pytest) and runs it once as an argv, with the program found on the daemon's PATH less any folder in the checkout. It runs in the author command fence: no network, the policy's denied folders hidden, writes only in the checkout and a fresh home, credentials stripped from the environment. A probe starts the fence first, so a fence that cannot start is "not run", never a test failure. Limit: 15 minutes or what is left of the run's time limit, whichever is less; the lease is kept with heartbeats meanwhile. The record holds the argv, the file that chose it, exit status, duration, the SHA-256 of the whole output and its last 4 KB, and passed, failed or not-run with a reason. It runs before the checkout is read again, so the custody check after the run covers it.
- **Contract** (`spec/work.tsp`, `spec/api.tsp`): `TestRun`, `Run.tests?`, `Completion.tests?`; regenerated.
- **API** (`services/api/src/work.ts`). The record is stored on the author run (validated, secrets masked; dropped for any run that is not an author's in a checkout). Failed: a `package.tests` event, the work goes back to the author with a `TESTS` finding (output tail as evidence) and no pre-check is queued; on round 3 nothing is queued and the office shows a dispute. Not run: the pre-check runs, but a pass is recorded as inconclusive with "Tests did not run: <reason>" as the first finding. Passed: the pre-check gets `inputs/TESTS.json` and a brief section on what it may cite. No record (no checkout, an older daemon): unchanged.
- **Checker briefs** (`packs/software/roles/software-pre-check.md`, `packs/general/roles/pre-check.md`): cite `inputs/TESTS.json` for what it shows and nothing more.
- **Web** (`apps/web/src/components/TestsLine.tsx`): one line in the drawer's check row and the case view's review tab: "Tests passed (pnpm test, 41 s)", "Tests failed (...)" or "Tests did not run: ...", with the end of the output behind a fold when they did not pass.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

After a successful author run in a checkout the daemon runs the checkout's test command once in the author's sandbox with no network and records argv, exit status, duration, output digest and tail. Failed tests go back to the author as a counted round without a pre-check; tests that did not run never reach Ready to accept; passed tests reach the checker as an input. Cards without a record behave as before. The Go, API and web suites pass. The owner keeps the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
