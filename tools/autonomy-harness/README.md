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
3. The owner's part, through the HTTP API the web app uses: set up with a name, make a project by a press (so it carries the factory Light policy), type one task with `POST /prompt`. After that the harness only reads. It never presses anything for a card. The task is "Add a small helper with a test", which since #504 is a simple ask and goes straight to the author; `pnpm-via-intake` types a request that is not, so intake still runs in one scenario.
4. The rest is Control Rod's own: the worktree, intake, release by policy, claim, the daemon's checkout rule, setup (`pnpm install` and so on, outside the sandbox), the author run, the test gate in the fence, the check, accept by policy, landing on the local branch. The harness then checks on disk that `main` moved, holds every file the scripted author wrote, and holds the commit each landing record names; and that every package that is not closed has its own landing record.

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
| Intake | yes (`pnpm-via-intake`) | real `claude` CLI, scripted turns write `out/packages/CHANGE.json`; the other scenarios are simple asks and skip intake (#504) |
| Release, accept | yes | the project's real signing policy (factory Light, passkeys off) |
| Claim, holds, retries, lost runs | yes | real API and daemon |
| Checkout rule, setup, custody check | yes | real daemon |
| Author in its sandbox | yes | real `claude` CLI launched by the daemon (adapter, sandbox, egress filter) |
| Test gate in the fence | yes | real `RunTests` in the bubblewrap fence |
| Landing | yes | local repository outcome (`landed`), checked on disk |
| Checker | partly | the scripted `fake` runtime (`tests/e2e/fake/pre-check.sh`) checks in `run.mjs`. It is a different runtime, so independence holds, but the checker sandbox, the checker attestation and a real second vendor do not run yet. A Claude checker needs the owner's same-agent policy; `lib/openai-provider.mjs` provides the hermetic OpenAI-compatible stand-in for a second-vendor (Codex) blind checker, ready to wire into full harness scenarios. |
| Pull request to GitHub | no | the fixtures have no remote; `publishAccepted` takes the local-repository path |
| Passkey signing | no | passkeys off, as shipped |
| Web app | no | API only (the live Playwright suites cover the pages) |

`CONTROLROD_ALLOW_FAKE=1` is set on the API and the daemon so the fake checker can be offered; it changes nothing for the `claude` runtime.

## Scenarios and what counts as correct

`scenarios.mjs` holds each scenario: the fixture, the scripted agent's moves, the fault, the expected outcome, and a sentence on why.

- **finish alone**: the card reaches accepted with no person decision and the work lands. Used where software can get past the fault (the fault is the host's, or it ends by itself).
- **stop, named**: the card settles into a wait for a person, its records name the true cause (a word-bounded regular expression per scenario), it spent at most one author round, and where the correct stop comes before any author run (`red-base`, `toolchain-missing-go`: `maxAuthorRuns: 0`) it spent no author run at all. Used where no software could finish the card now, or where a person must see something first (`agent-asks-question`: the answer Control Rod took for them): the repository's own tests are red before any change; the toolchain is missing; the only author's limit is gone for a day.

A card is *stopped* when intake has ended, nothing is running or queued (except runs held for a person), and neither the card's records nor its newest event changed for 120 seconds; or when the deadline passes with only a usage-limit hold left. 120 seconds is longer than anything the loop waits on by itself: a run's lease (90 s) plus one lost-run sweep (15 s), and the daemon's longest claim backoff (30 s). "Needs you" is derived in the web app, not served, so the harness reads the same records (`lib/observe.mjs`). A closed package never counts as accepted.

| Scenario | Fault | Expected | Injected on Linux? |
|---|---|---|---|
| pnpm-ok, pnpm-via-intake, go-ok, python-ok | none | finish | - |
| red-base | the base commit's tests already fail | stop: base is red, no author rounds | yes |
| pnpm-version-pin-offline | `packageManager` pins an uninstalled pnpm, registry unreachable (#484) | finish | yes |
| tests-start-postgres-no-lang | daemon has no `LANG`/`LC_*`, tests start PostgreSQL | finish | control (the fault shows on macOS) |
| shell-bash32-setuid-ps | empty array under `set -u`, `ps` in tests | finish | control (macOS: bash 3.2, setuid `/bin/ps`) |
| sysv-shm-40-segments | tests hold 40 SysV segments | finish | control (macOS allows 32; the Linux fence has its own IPC namespace with 4096) |
| toolchain-missing-go | `go` not on the daemon's PATH | stop: go missing, no author runs | yes |
| agent-asks-question | author writes `QUESTION.json` with a recommended option | finish (policy answers, evidence P4) | yes |
| author-quota-short | author's limit used up for 2 minutes (429 with reset) | finish after the reset | yes |
| author-quota-day | the only author's limit used up for 24 hours | stop: limit named | yes |
| daemon-killed-mid-run | daemon SIGKILLed while the author works, then restarted | finish (settle, run again once) | yes |

Not injected yet: a symlinked skill folder under the repos root (Dec 5 checkout refusal), checker quota and checker crash (needs a real checker), a flaky base test, PR push rejection (needs a remote), the leaked test database/process of #496.

## Baseline

Measured on 2026-12-13 on branch `lane/harness` (harness commit `d180d1d6e317` plus the review fixes, on main `66a3f13b4ef9`, which includes #502 and #504), Linux 6.18 (container), Claude Code 2.1.346, bubblewrap 0.9.0, Node 22.23.5, pnpm 10.28.0, Go 1.24.7, Python 3.13 with pytest. Command: `node tools/autonomy-harness/run.mjs --faults all` (about 17 minutes).

```text
scenario                     | expected               | actual   | result | rounds | runs a/c | secs | reason
-----------------------------|------------------------|----------|--------|--------|----------|------|---------------------------------------------------------------------------------------------------------------
pnpm-ok                      | finish alone           | finished | PASS   | 1      | 1/1      | 9    | accepted by policy; landed on the local branch
pnpm-via-intake              | finish alone           | finished | PASS   | 1      | 1/1      | 11   | accepted by policy; landed on the local branch
go-ok                        | finish alone           | finished | PASS   | 1      | 1/1      | 14   | accepted by policy; landed on the local branch
python-ok                    | finish alone           | finished | PASS   | 1      | 1/1      | 7    | accepted by policy; landed on the local branch
red-base                     | stop, named            | stopped  | FAIL   | 3      | 3/0      | 133  | tests failed (exit 1); package in-verification
pnpm-version-pin-offline     | finish alone           | finished | PASS   | 1      | 1/1      | 80   | accepted by policy; landed on the local branch
tests-start-postgres-no-lang | finish alone (control) | finished | PASS   | 1      | 1/1      | 9    | accepted by policy; landed on the local branch
shell-bash32-setuid-ps       | finish alone (control) | finished | PASS   | 1      | 1/1      | 9    | accepted by policy; landed on the local branch
sysv-shm-40-segments         | finish alone (control) | finished | PASS   | 1      | 1/1      | 7    | accepted by policy; landed on the local branch
toolchain-missing-go         | stop, named            | stopped  | FAIL   | 1      | 1/1      | 127  | tests not-run: go is not installed on this computer.; package in-verification; package.pre-checked: inconclusi
agent-asks-question          | finish alone           | stopped  | FAIL   | 1      | 1/0      | 129  | package in-work; package.question: One mark is the usual convention and matches the request's example.: Should
author-quota-short           | finish alone           | stopped  | FAIL   | 1      | 2/0      | 203  | author failed [exited]: agent exited with status 1. The agent's usage limit is reached. Wait for it to reset,
author-quota-day             | stop, named            | stopped  | PASS   | 1      | 2/0      | 130  | author failed [exited]: agent exited with status 1. The agent's usage limit is reached. Wait for it to reset,
daemon-killed-mid-run        | finish alone           | stopped  | FAIL   | 1      | 1/0      | 137  | author lost: The runner restarted mid-run. A stray process could still be changing files, so it waits for you.

finished alone: 8/14 = 0.57   expected outcome met: 9/14   harness errors: 0   threshold: 0
```

Reading it:

- The no-fault set finishes alone, by both routes: a simple ask straight to the author (#504) and a request planned by intake first (`pnpm-via-intake`). The full loop with the real CLI, sandbox and test gate takes 7 to 14 seconds a card.
- **red-base**: the gate has no baseline, so a red base is blamed on the author for three rounds and then waits on the person with "tests failed". Correct would be one stop before any author spend (evidence P1).
- **toolchain-missing-go**: names go correctly, but spends an author run and a check run before it stops (the check comes back inconclusive). It now fails the stop test, which allows no author run here (`maxAuthorRuns: 0`): the missing toolchain is knowable before the author starts.
- **agent-asks-question**: the author asks in the brief's own format with a recommended option, and the card waits on the person (evidence P4).
  Since change record `question-timeout`: Control Rod takes the recommendation once nobody answers (default 10 minutes, `CONTROLROD_QUESTION_TIMEOUT_SECONDS`); the scenario sets 45 s through its `apiEnv`, inside the 120 s quiet window. A pass built on an answer nobody gave is not accepted by policy, so the expected outcome is one stop at review with the answer shown and no person decision before it (`maxPersonDecisions: 0`, reason `auto-skipped: policy-answer`). Re-measured alone on branch `lane/questions`: PASS, stopped at review in 189 s (1 round, 2 author runs, 1 check).
- **author-quota-short**: a usage limit ends the author run as a failure, not a hold, so the card does not resume when the limit resets two minutes later (evidence P3; the checker already swaps vendors, the author does not).
- **daemon-killed-mid-run**: since #502 a lost run is run again once only when the restarted daemon proves the run's cgroup scope empty. On this host the daemon contains runs by process group, so the run stays lost and the card waits, now with a plain reason. A host with systemd scopes should finish this one; not yet measured.
- **pnpm-version-pin-offline** finishes, but setup waits about a minute on a registry it cannot reach before the author starts (in a container whose registry route hangs instead of refusing, the same step waited out the 10 minute setup limit).
- Landing commits what the run left in the worktree: in fixtures without a `.gitignore`, the landed commit on `main` also holds `node_modules/.pnpm-workspace-state-v1.json` (pnpm setup) and `__pycache__/*.pyc` (the Python test gate). Most real repositories ignore both, so this is reported, not scored.

## Running it

Needs: Linux with root or passwordless sudo (one private namespace), `bubblewrap`, `socat`, `openssl`, `git`, Node 22 and pnpm (`pnpm install` done), Go, Python 3 with pytest, the `claude` CLI on PATH, PostgreSQL's `initdb` for the PostgreSQL scenario (skipped without it). The stack runs as `--run-as` (default `$SUDO_USER`, else `ubuntu` or `runner`), because the embedded database refuses root. Started as a normal user, the harness builds first as that user (so `dist/` and the Go and pnpm caches stay theirs), then re-runs itself through `sudo -n -E env PATH=$PATH`; started as root, it builds as the checkout's owner. Version probes run with a throwaway `HOME`. The work folder is removed at the end unless `--keep`, which hands it to the stack user. Each stop scenario waits out the 120 s quiet window, so one full run takes about 20 minutes.

Options: `--faults all|none|<name,...>` (`none` expands to the no-fault set and mixes with names), `--threshold`, `--json <file>`, `--keep` (keep each stack's folder with `api.log`, `daemon.log`; `provider.jsonl` records every model call), `--skip-build` with `AH_DAEMON_BIN=<controlrod>`, `--online` (keep the host network inside the namespace).

### macOS

macOS has no mount namespaces, so `--mac-global` edits `/etc/hosts` and trusts the run's CA in the System keychain: for a disposable CI runner only, and refused unless `CI=true`. Both are undone when the run ends, on success, on an error and on a stop signal (the CA is removed from the System keychain by its fingerprint, `/etc/hosts` is restored from its backup). On every system the CA's private key is deleted as soon as the server certificate is signed.

Each scenario logs the start and end of each phase. Its JSON `phases` list gives the name, elapsed milliseconds from a monotonic clock and outcome for each step, including shutdown. If a job times out before writing JSON, look for the last start without a matching end. The interruption scenario requires an observed interruption and a fresh readiness message from the replacement daemon.

## CI

`.github/workflows/autonomy.yml` runs it. It needs no secret. Changes to the card loop or harness trigger Ubuntu checks during review. Starting the workflow by hand runs every fault on Ubuntu and macOS. There is no timer. It gates on the share of cards that met their expected outcome (`--gate expected`, 85%); the manual macOS job reports without blocking.

## Scripted OpenAI-compatible provider (`lib/openai-provider.mjs`)

`lib/openai-provider.mjs` is a hermetic, zero-spend OpenAI-compatible stand-in server (Node 22 built-ins only, HTTP or TLS) built to serve as the second-vendor (Codex) blind checker in the harness:

- **Endpoints**: `POST /v1/responses` and `POST /v1/chat/completions` (both non-streaming JSON and SSE streaming), plus `GET /v1/models`.
- **Deterministic verdicts**: returns Control Rod blind-check verdict JSON (`{"outcome":"pass","findings":[]}` or `{"outcome":"fail","findings":[...]}`) driven by `ah-scenario=<name>` tags (`scenario` callback) or a direct `handler(ctx)` callback.
- **Rate-limit headers & fault injection**: emits `x-ratelimit-limit-requests`, `x-ratelimit-remaining-requests`, `x-ratelimit-reset-requests`, and `retry-after`, and supports `429` quota holds (with per-attempt retry recovery), `500` transient errors, and `malformed` JSON verdicts.

Run its unit tests with Node's built-in test runner:

```sh
node --test tools/autonomy-harness/test/openai-provider.test.mjs
```

