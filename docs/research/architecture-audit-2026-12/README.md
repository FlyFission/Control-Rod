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
- Citations can be checked by a script: each is `path:line` or `path:line-line`, relative to the repo root.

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
| `inputs/` | Command output used as evidence (below) | done for Task 1; later tasks add files |
| `02-inventory.md` | Duplicated state, unfinished abstractions, dead and stub paths, inconsistent enforcement, front-end and back-end mismatches | later task |
| `03-threat-model-refresh.md` | Each row of `docs/threat-model.md` checked against the code, plus new rows and proposed red-team cases (proposed, not added) | later task |
| `04-findings.md` | Findings ranked by severity, confidence and effort, each with evidence | later task |
| `05-ledger.md` | Keep, simplify, replace or remove, per component, with migration risk and no rewrite commitment | later task |
| `06-roadmap.md` | Ordered remediation options and the regression tests each would need | later task |

The names of the later files are planned and may change as those tasks are written.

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
