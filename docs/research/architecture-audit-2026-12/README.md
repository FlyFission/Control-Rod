# Architecture, security and simplification audit, December 2026

This folder is a self-check. An AI agent wrote it by reading the code, and AI agents wrote much of that code. It is not an independent review, and nothing in it should be read as one. We invite outside review of every finding and every citation.

## Purpose

Answer GitHub issue #127 as documents: follow one request through the system, list what is duplicated, unfinished or inconsistently enforced, re-check the threat model against the code, rank what we find, and set out options for a simpler design. No code changes. No rewrite is proposed or promised.

## Pinned commit

All citations are against commit `f0e238ba0fe390bac118b98f1a4905431c03ef94` (2026-12-07, "Build(deps): bump jdx/mise-action from 5.2.9 to 5.4.0 (#295)"). The same value is in `inputs/commit.txt`. Line numbers move when the code does. Read a citation at that commit: `git show f0e238ba:<path>`.

## Method

- Code first. Every statement about the system cites `path:line` at the pinned commit, or a test name, or a merged pull request number. A statement I could not confirm in code says "not confirmed" and names what I looked at.
- `docs/status.md` is dated 2026-11-23 and is out of date in places. It is not used as evidence of current behaviour.
- No number is typed by hand. Counts (lines, files, routes, kernel actions, tests) come from a command whose output is in `inputs/`. Each file there starts with the command that made it.
- Trust-surface code (`kernel/`, `services/api/kernel/`, `daemon/internal/runner/`, `spec/`, `policies/`, `docs/adr/`) was read and cited. Nothing under those paths was edited.
- Citations can be checked by a script: each is `path:line` or `path:line-line`, relative to the repo root. `inputs/check-citations.py` confirms only that each cited file exists at the pinned commit and that the line range falls inside it. It does not confirm that the cited lines say what the text claims; that was checked by hand on a sample.

## Scales

These three scales are used in every later document.

| Scale | Values | Meaning |
|---|---|---|
| Severity | high, medium, low | By what goes wrong and for whom. High: a person could be shown or sign something that is not true, or data could leave its lane. Medium: the control can be bypassed or fails only under an unusual condition. Low: friction, confusion or cost, with no loss of control. |
| Confidence | confirmed in code, likely, not confirmed | Confirmed in code: I read the lines that do it. Likely: the code points that way but I did not trace the whole path. Not confirmed: I could not find it, or could not settle it by reading. |
| Effort | S, M, L | S is under a day. M is days. L is weeks. |

## Limits

- No benchmarks were run. Any statement about speed or size comes from a counted input, not a measurement of the running system.
- No dynamic testing. No test suite, daemon, API server or agent CLI was run for this audit. Reading code cannot show what a real agent does inside the sandbox.
- One commit. Nothing here says how the code looked before or will look after.
- Line counts in `inputs/lines-per-top-folder.txt` include non-code files (change records, design files, generated files). They are counts of lines, not a measure of how much code there is.
- JS dependencies were not installed, so no TypeScript tool was run.
- The author is an AI agent working alone, in one pass.

## Contents

| File | What it is | Status |
|---|---|---|
| `README.md` | This file | done |
| `01-request-trace.md` | One request from the web form to the offline receipt check, hop by hop | done |
| `inputs/` | Command output used as evidence (below) | done |
| `02-inventory.md` | Duplicated state, unfinished abstractions, dead and stub paths, inconsistent enforcement, front-end and back-end mismatches | done |
| `03-threat-model-recheck.md` | Each row of `docs/threat-model.md` checked against the code, the six areas, and proposed red-team cases (proposed, not added) | done |
| `04-findings.md` | Findings ranked by severity, confidence and effort, each with evidence and a suggested regression test, and the evidence that needs no action | done |
| `05-keep-simplify-replace-remove.md` | Keep, simplify, replace or remove, per component, with cost, a simpler alternative, migration risk and a verdict. Nothing was benchmarked or prototyped | done |
| `06-target-and-roadmap.md` | The current architecture with the simplify verdicts applied, then options in priority order with the regression tests each needs, and which touch a trust surface. No rewrite is proposed | done |

### Inputs

| File | Command in its first line |
|---|---|
| `inputs/commit.txt` | `git rev-parse HEAD` and the commit line |
| `inputs/lines-per-top-folder.txt` | lines and files per top-level folder, from `git ls-files` and `wc -l` |
| `inputs/api-routes.txt` | route registrations in five API files (script text at the end of the file) |
| `inputs/api-src-file-sizes.txt` | `wc -l` of `services/api/src/*.ts`, largest first |
| `inputs/command-catalog.txt` | the named database commands in `services/api/src/commands/catalog.ts` |
| `inputs/decide-call-sites.txt` | every `decide(` call in the API |
| `inputs/kernel-actions.txt` | the kernel's `Action` enum |
| `inputs/kernel-transition-arms.txt` | the kernel's transition rows (lines of `decide()`) |
| `inputs/kernel-reason-codes.txt` | the kernel's `ReasonCode` enum |
| `inputs/adr-status.txt` | the first Status line of each ADR |
| `inputs/test-files-per-top-folder.txt` | count of test files per top-level folder |
| `inputs/daemon-go-files.txt` | non-test Go files per daemon package |
| `inputs/unused-exports-api.txt` | exported TypeScript values in `services/api/src` with no production user in another file (script at the end) |
| `inputs/unused-exports-go.txt` | exported Go functions in the daemon with no caller outside tests (script at the end) |
| `inputs/unimported-api-modules.txt` | API source files no other production file imports |
| `inputs/web-api-route-match.txt` | web client calls matched against API routes |
| `inputs/passkeys-sites.txt` | every place the API reads `CONTROLROD_PASSKEYS` or `passkeysOn()` |
| `inputs/admin-command-signatures.txt` | the signature mode of each administrative command |
| `inputs/redteam-status.txt` | each red-team case and its status, and any case ID named outside the catalog |
| `inputs/workbench-kinds-usage.txt` | the workbench record kinds and where each is read or written |
| `inputs/kernel-reason-and-action-use.txt` | where the kernel's reason codes and actions are produced and used |
| `inputs/runtime-lists.txt` | the places that list runtimes and provider aliases |
| `inputs/placeholder-folders.txt` | top-level folders that hold a README and little else |
| `inputs/unbuilt-controls-search.txt` | search for Cedar, Tessera, Rekor, timestamps and witness in code |
| `inputs/db-guards.txt` | database triggers per table and what the application login may change |
| `inputs/secrets-masking-search.txt` | search for masking or redaction of secrets in daemon and API code |
| `inputs/threat-model-verdict-counts.txt` | counts of verdicts in the verdict table of `03-threat-model-recheck.md` (script at the end) |
| `inputs/component-sizes.txt` | files and lines per component, from `component-sizes.py` (script in the folder) |
| `inputs/contract-consumers.txt` | generated contract files, their readers, the embedded Go schemas, the committed WASM files and the `pnpm spec` line |
| `inputs/ci-jobs-and-tools.txt` | CI job names, and counts of the Python files in `tools/` by kind |
| `inputs/adr-code-search.txt` | searches for DBOS, wazero and row-level security in code and ADRs, and for dependency, check-in and same-agent code (E-9 to E-11, U-6, U-7 in `02-inventory.md`) |
| `inputs/finding-counts.txt` | rows of `04-findings.md` by severity, confidence and effort, from `count-findings.py` |
| `inputs/check-citations.txt` | every `path:line` citation in this folder checked against the pinned commit, from `check-citations.py` |
| `inputs/check-ledger-links.txt` | finding ids used in 05 and 06 exist in 04, and every item in 02 and row in 03 is linked from 04, from `check-ledger-links.py` |
| `inputs/electron-adr-search.txt` | search of `docs/adr` for Electron (no ADR chose it) |
