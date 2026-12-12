# Risk: the project's tests run before the model check

- **Mode:** Standard
- Execution owner: Claude Code, 2026-12-11.
- Decision owner: Ben Huffer. `daemon/internal/runner/` and `spec/` are trust surfaces; no kernel decision function, policy, red-team fixture or workflow is edited.
- Scope: as in [basis](basis.md#design).

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | The tests run code an agent wrote, on the owner's machine. | Argv only, no shell. The author command fence: no network, the run policy's denied folders hidden (home, logins, the daemon's home), writes only in the checkout and a fresh home, credentials stripped from the environment, the program never found in the checkout by name. Process group killed at the end and anything that left it followed (`strays`). | A test run that reaches the network, reads a denied folder or writes outside the checkout. |
| R-01b | On macOS the test fence opens the machine's own loopback (127.0.0.1, ::1) and Unix sockets in its writable folders, so a project's tests can start their own database or server. A test could reach another service listening on loopback. | Owner's decision, Ben Huffer, "Yes, local only", 2026-12-12T01:16:26Z. Internet stays denied; home, logins and the daemon's home stay hidden; Grok's and OpenCode's command profiles never get it (`TestCommandProfileLoopbackOnlyForTheTestFence`). Linux keeps a private loopback in its own network namespace. | A test run on macOS that reaches a non-loopback address, or a Grok command profile with a loopback allow. |
| R-02 | A sandbox or machine problem (a tool installed in the hidden home folder, a fence that cannot start) reads as the author's failure and spends rounds. | The fence is probed first; a tool in a hidden folder, a missing tool, a refused sandbox, a timeout or a stop is "not run" with the reason, never "failed". Failed means the command itself exited non-zero. | A "failed" record whose output shows the sandbox, not a test. |
| R-03 | Tests that fail for environment reasons (the monorepo's `pnpm test` with turbo and initdb under the sandbox, seen 2026-12-11) send good work back three times. | The card shows the command, exit status and the end of the output, so the person sees why. After round 3 the card waits on the person (dispute), who can accept with findings or return it. | Cards in a project whose tests cannot pass in the sandbox: a per-project test command or opt-out would be a separate owner decision. |
| R-04 | The author edits the test script to make it pass. | The checker sees the deliverables, including any change to package.json, and the card names the command. | A card that passed with a weakened test script. |
| R-05 | The checker treats passed tests as the whole check. | The brief says the record covers that one command and nothing more. | A pass that cites only TESTS.json for a criterion it does not cover. |
| R-06 | Tests write files into the checkout (caches, build output). | The same as when the author runs them; they run before the checkout is read again, so the custody check covers them. | A deliverable patch that carries test output. |

## Selected mode

- **Mode:** Standard
- Basis: reversible by revert; no migration (the record lives in the run body); additive contract inside API 0.1.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

As in [basis](basis.md#exit-criteria).

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
