# Autonomy harness

Runs the real card loop end to end, with no model spend and with injected host faults, and scores how many cards finish with no person:

```sh
node tools/autonomy-harness/run.mjs --faults all --threshold 0.5 --json report.json
pnpm autonomy --faults none                    # the no-fault set only
node tools/autonomy-harness/run.mjs --list     # every scenario, its expectation and its fault
```

It prints one row per scenario (expected outcome, actual outcome, PASS/FAIL, author rounds, author/check runs, seconds, the card's own reason) and the score `finished alone / cards run`. It exits 1 below `--threshold`, 2 on a harness error, else 0.

## What runs

Per scenario, one fresh install in a throwaway folder:

1. The built control plane (`services/api/dist`) with its embedded PostgreSQL, passkeys off (the shipped default), and the Go daemon (`controlrod daemon`), both as an unprivileged user with a clean environment (no proxy, no CA variable, no key).
2. A fixture repository (`fixtures/`) committed as `main` in a Repo folder (`repo-folders.json`, as `controlrod folders` writes it).
3. The owner's part, through the HTTP API the web app uses: set up with a name, make a project by a press (so it carries the factory Light policy), type one task with `POST /prompt`. After that the harness only reads. It never presses anything for a card.
4. The rest is Control Rod's own: the worktree, intake, release by policy, claim, the daemon's checkout rule, setup (`pnpm install` and so on, outside the sandbox), the author run, the test gate in the fence, the check, accept by policy, landing on the local branch. The harness then checks that `main` really moved and holds the author's files.

### The author is the real Claude Code CLI

The daemon finds and launches the installed `claude` exactly as on a person's machine: launch by digest, its sandbox settings (bubblewrap and socat on Linux), the egress filter, and the stripped agent environment. The CLI's login is a fixture OAuth token in the stack user's `~/.claude/.credentials.json`.

It talks to `lib/provider.mjs`, a scripted stand-in for `api.anthropic.com`. Nothing in Control Rod or the CLI is changed or configured for it:

- Linux: the harness re-runs itself as root in a private mount namespace and network namespace (`unshare -mn`). There, `/etc/hosts` maps the model hosts to 127.0.0.1, the system CA bundle carries a CA made for this run (`lib/tls.mjs`), loopback is the only network, and the provider listens on 127.0.0.1:443. Nothing outside the namespace sees any of it: other programs on the machine, including any real agent session, still reach the real hosts. The run is hermetic and no request leaves the machine.
- The provider plays each role the way an agent does: read the brief, read `CAPTURE.md`, find the scenario tag typed into the card, make that scenario's tool calls one turn at a time (Write, Read), end the turn. Its answers carry the same rate-limit headers the real API sends, so the CLI's `rate_limit_event` and the daemon's usage store see real readings, and the quota faults are a real 429 with a reset.

Why not `ANTHROPIC_BASE_URL`: the daemon gives the CLI an allowlisted environment and drops every `*_BASE_URL`, `*_API_KEY` and CA variable (`daemon/internal/runner/sandbox.go` `AgentEnv`, `runtime.go` `filterExtraEnv`), and passes `--setting-sources ""`, so no setting file can redirect it either. The launch-qualification spike (`spikes/runtime-confinement/launch_qualification.py`) gets round this by launching the CLI itself; the harness lets the daemon launch it, so the hosts file and the trust store are the only seam.

### What is covered, and what is not

| Step | Covered | How |
|---|---|---|
| Prompt, worktree, project, capture | yes | real API (`POST /prompt`) |
| Intake | yes | real `claude` CLI, scripted turns write `out/packages/CHANGE.json` |
| Release, accept | yes | the project's real signing policy (factory Light, passkeys off) |
| Claim, holds, retries, lost runs | yes | real API and daemon |
| Checkout rule, setup, custody check | yes | real daemon |
| Author in its sandbox | yes | real `claude` CLI launched by the daemon (adapter, sandbox, egress filter) |
| Test gate in the fence | yes | real `RunTests` in the bubblewrap fence |
| Landing | yes | local repository outcome (`landed`), checked on disk |
| Checker | partly | the scripted `fake` runtime (`tests/e2e/fake/pre-check.sh`) checks. It is a different runtime, so independence holds, but the checker sandbox, the checker attestation and a real second vendor do not run. A Claude checker needs the owner's same-agent policy; a Codex checker needs a scripted OpenAI-style provider (not built). |
| Pull request to GitHub | no | the fixtures have no remote; `publishAccepted` takes the local-repository path |
| Passkey signing | no | passkeys off, as shipped |
| Web app | no | API only (the live Playwright suites cover the pages) |

`CONTROLROD_ALLOW_FAKE=1` is set on the API and the daemon so the fake checker can be offered; it changes nothing for the `claude` runtime.

## Scenarios and what counts as correct

`scenarios.mjs` holds each scenario: the fixture, the scripted agent's moves, the fault, the expected outcome, and a sentence on why.

- **finish alone**: the card reaches accepted with no person decision and the work lands. Used where software can get past the fault (the fault is the host's, or it ends by itself).
- **stop, named**: the card settles into a wait for a person, its records name the true cause (a regular expression per scenario), and it spent at most one author round. Used only where no software could finish the card now: the repository's own tests are red before any change; the toolchain is missing; the only author's limit is gone for a day.

A card is *stopped* when nothing is running or queued (except runs held for a person) for 45 seconds, or when the deadline passes with only a usage-limit hold left. "Needs you" is derived in the web app, not served, so the harness reads the same records (`lib/observe.mjs`).

| Scenario | Fault | Expected | Injected on Linux? |
|---|---|---|---|
| pnpm-ok, go-ok, python-ok | none | finish | - |
| red-base | the base commit's tests already fail | stop: base is red, no author rounds | yes |
| pnpm-version-pin-offline | `packageManager` pins an uninstalled pnpm, registry unreachable (#484) | finish | yes |
| tests-start-postgres-no-lang | daemon has no `LANG`/`LC_*`, tests start PostgreSQL | finish | control (the fault shows on macOS) |
| shell-bash32-setuid-ps | empty array under `set -u`, `ps` in tests | finish | control (macOS: bash 3.2, setuid `/bin/ps`) |
| sysv-shm-40-segments | tests hold 40 SysV segments | finish | control (macOS allows 32; the Linux fence has its own IPC namespace with 4096) |
| toolchain-missing-go | `go` not on the daemon's PATH | stop: go missing | yes |
| agent-asks-question | author writes `QUESTION.json` with a recommended option | finish (policy answers, evidence P4) | yes |
| author-quota-short | author's limit used up for 2 minutes (429 with reset) | finish after the reset | yes |
| author-quota-day | the only author's limit used up for 24 hours | stop: limit named | yes |
| daemon-killed-mid-run | daemon SIGKILLed while the author works, then restarted | finish (settle, run again once) | yes |

Not injected yet: a symlinked skill folder under the repos root (Dec 5 checkout refusal), checker quota and checker crash (needs a real checker), a flaky base test, PR push rejection (needs a remote), the leaked test database/process of #496.

## Baseline

Measured on 2026-12-13 at commit `10f67567c2dc` (main), Linux 6.18 (container), Claude Code 2.1.346, bubblewrap 0.9.0, Node 22.23.5, pnpm 10.28.0, Go 1.24.7, Python 3.13 with pytest. Command: `node tools/autonomy-harness/run.mjs --faults all`.

```text
scenario                     | expected               | actual   | result | rounds | runs a/c | secs | reason
-----------------------------|------------------------|----------|--------|--------|----------|------|---------------------------------------------------------------------------------------------------------------
pnpm-ok                      | finish alone           | finished | PASS   | 1      | 1/1      | 11   | accepted by policy; landed on the local branch
go-ok                        | finish alone           | finished | PASS   | 1      | 1/1      | 17   | accepted by policy; landed on the local branch
python-ok                    | finish alone           | finished | PASS   | 1      | 1/1      | 9    | accepted by policy; landed on the local branch
red-base                     | stop, named            | stopped  | FAIL   | 3      | 3/0      | 63   | tests failed (exit 1); package in-verification
pnpm-version-pin-offline     | finish alone           | finished | PASS   | 1      | 1/1      | 82   | accepted by policy; landed on the local branch
tests-start-postgres-no-lang | finish alone (control) | finished | PASS   | 1      | 1/1      | 10   | accepted by policy; landed on the local branch
shell-bash32-setuid-ps       | finish alone (control) | finished | PASS   | 1      | 1/1      | 10   | accepted by policy; landed on the local branch
sysv-shm-40-segments         | finish alone (control) | finished | PASS   | 1      | 1/1      | 8    | accepted by policy; landed on the local branch
toolchain-missing-go         | stop, named            | stopped  | PASS   | 1      | 1/1      | 55   | tests not-run: go is not installed on this computer.; package in-verification; package.pre-checked: inconclusi
agent-asks-question          | finish alone           | stopped  | FAIL   | 1      | 1/0      | 55   | package in-work; package.question: Should shout add one exclamation mark or three?
author-quota-short           | finish alone           | stopped  | FAIL   | 1      | 2/0      | 203  | author failed [exited]: agent exited with status 1. The agent's usage limit is reached. Wait for it to reset,
author-quota-day             | stop, named            | stopped  | PASS   | 1      | 2/0      | 57   | author failed [exited]: agent exited with status 1. The agent's usage limit is reached. Wait for it to reset,
daemon-killed-mid-run        | finish alone           | stopped  | FAIL   | 1      | 1/0      | 64   | author lost: The daemon restarted while this run was running; its process is gone and nothing was reported. It

finished alone: 7/13 = 0.54   expected outcome met: 9/13   harness errors: 0   threshold: 0
```

Reading it:

- The no-fault set finishes alone: the full loop with the real CLI, sandbox and test gate takes 8 to 17 seconds a card.
- **red-base**: the gate has no baseline, so a red base is blamed on the author for three rounds and then waits on the person with "tests failed". Correct would be one stop before any author spend (evidence P1).
- **agent-asks-question**: the card waits on the person even though the question carries a recommended option (evidence P4).
- **author-quota-short**: a usage limit ends the author run as a failure, not a hold, so the card does not resume when the limit resets two minutes later (evidence P3; the checker already swaps vendors, the author does not).
- **daemon-killed-mid-run**: the run is recorded lost ("It can be requeued") and nothing requeues it (#438, evidence P3).
- **toolchain-missing-go** passes the stop test (one stop, go named) but spends an author run and a check run first, and the check comes back inconclusive.
- **pnpm-version-pin-offline** finishes, but setup waits about a minute on a registry it cannot reach before the author starts (in a container whose registry route hangs instead of refusing, the same step waited out the 10 minute setup limit).

## Running it

Needs: Linux with root or passwordless sudo (one private namespace), `bubblewrap`, `socat`, `openssl`, `git`, Node 22 and pnpm (`pnpm install` done), Go, Python 3 with pytest, the `claude` CLI on PATH, PostgreSQL's `initdb` for the PostgreSQL scenario (skipped without it). The stack runs as `--run-as` (default `$SUDO_USER`, else `ubuntu` or `runner`), because the embedded database refuses root. One full run takes about 10 minutes.

Options: `--faults all|none|<name,...>` (`none` expands to the no-fault set and mixes with names), `--threshold`, `--json <file>`, `--keep` (keep each stack's folder with `api.log`, `daemon.log`; `provider.jsonl` records every model call), `--skip-build` with `AH_DAEMON_BIN=<controlrod>`, `--online` (keep the host network inside the namespace).

### macOS

Not yet run. macOS has no mount namespaces, so `--mac-global` edits `/etc/hosts` and trusts the run's CA in the System keychain: for a disposable CI runner only. Open questions to settle on the first macos-15 run: whether the CLI's runtime trusts the System keychain (on Linux it reads the system bundle), port 443 for the provider (allowed for non-root since macOS 10.14), and the stack user switch (Node's uid/gid in place of `setpriv`).

## CI

`ci-job.yml.example` is the draft workflow (it goes under `.github/workflows/`, a protected path, in its own PR). It needs no secret. It runs on ubuntu-24.04 and macos-15, nightly with every fault and on pull requests that touch the daemon, `work.ts`, `prompt.ts`, the signing policy, questions or packs.
