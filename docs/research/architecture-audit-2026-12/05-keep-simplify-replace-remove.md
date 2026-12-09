# 05. Keep, simplify, replace or remove

This is a self-check by one AI agent reading code at commit `f0e238ba`. It is not an independent review. Nothing was benchmarked, built or prototyped. Every comparison below is analysis from reading, and every alternative is untried.

## Summary

- Eight components, one section each, then one section on a whole-stack alternative (a one-language TypeScript stack): the Rust kernel, the WASM binding, the TypeSpec contracts and generated code, the Fastify and Postgres API, the Go daemon, the React web app, the Electron shell and the Python tools. Each has what it buys, what it costs, a simpler alternative, what migrating would risk, and a verdict.
- No component gets "replace" or "remove". Nothing I read shows that a component costs more than it buys, and I tried none of the alternatives. Three get "simplify": the API, the Go daemon and the Python tools. The rest are "keep". For two of those keeps (the web app and the Electron shell) the keep is a default, not argued: I found no evidence for or against.
- The costs that recur are not in any one component. They are copies of the same rule (`F-14`, `F-27`, `F-37`), documents that name parts the code lacks (`F-07`, `F-20`), and code with no caller (`F-35`, `F-44`).
- Sizes come from `inputs/component-sizes.txt`, `inputs/contract-consumers.txt` and `inputs/ci-jobs-and-tools.txt`. They are lines and files, not measures of effort.
- Verdict confidence uses the scale in `README.md`. "Likely" means the code points that way and I did not trace the whole path.

## How to read the sizes

- "Non-test" and "test" are split by path and file name in `inputs/component-sizes.py`. Lines include comments and non-code text.
- A change crosses languages as follows. These are counted by reading, not measured.
  - A lifecycle rule: Rust (`kernel/src/transition.rs`), the golden table and its tests (`kernel/tests/`), the Quint model (`models/package-lifecycle.qnt`), a rebuild of the committed WASM (`scripts/build-kernel-wasm.sh`) and the TypeScript call site. Add Go if the daemon's own copy of the independence rule changes (`F-14`).
  - A new record field: TypeSpec, then `pnpm spec` (`package.json:14`, three steps), then the TypeScript API and web, and Go if the field is in the runner schemas (`scripts/generate-runner-schemas.mjs`).
  - A new agent runtime: a Go adapter, then the TypeScript lists in the places `F-37` names, then the web list.

## Verdicts at a glance

| Component | Verdict | Confidence | Findings it touches |
|---|---|---|---|
| Rust kernel | keep | likely | F-10, F-20, F-14 |
| WASM binding | keep | likely | F-07 |
| TypeSpec contracts and generated code | keep | likely | F-16 |
| Fastify and Postgres API | simplify | likely | F-15, F-14, F-27, F-12, F-35, F-44, F-39 |
| Go daemon | simplify | likely | F-05, F-29, F-25, F-06 |
| React web app | keep by default, not argued | likely | F-01, F-04, F-42, F-43 |
| Electron shell | keep by default, not argued | not confirmed | none |
| Python tools | simplify | likely | none |

## 1. Rust kernel

- **What it buys.** One pure function decides every package status change and refuses by default (`kernel/src/lib.rs:1-5`, `kernel/src/transition.rs:264`, `:361`). ADR 0003 gives Rust the kernel (`docs/adr/0003-languages-by-layer.md:7`). Every API decision goes through it: each kernel action has an API call site (`inputs/decide-call-sites.txt`, `inputs/kernel-actions.txt`). A golden table test covers every state, action and actor once (`kernel/tests/transition_table.rs:170`), and a Quint model is checked in CI (`.github/workflows/ci.yml:190-194`).
- **What it costs.** 1278 non-test lines in 6 files, and 975 test lines. A second toolchain, a CI job (`.github/workflows/ci.yml:57`) and a rebuild-and-diff job for the WASM (`:83`). A rule change touches Rust, the table, the Quint model and the committed build. The kernel names Cedar authority and custody as coming in Phase 1 (`kernel/src/lib.rs:8-9`); they are not built (F-20).
- **Simpler alternative.** Port the lifecycle match to TypeScript in the API and drop the Rust crate and the WASM step. Keep the golden table and the Quint model as the checks. Untried.
- **What migrating would risk.** The kernel is a trust surface (`kernel/`). The rule that the decision function has no clock, network, randomness or file access is held by the crate boundary; in TypeScript it would be held by a lint rule or by convention. The digest vectors are shared with Go and Python (`docs/adr/0005-contracts-typespec.md:10`), so a port needs a TypeScript digest that stays byte-identical. The owner's signature would be needed.
- **Verdict.** Keep. Confidence likely. The kernel is small, its golden table covers every state, action and actor, and the audit found its gaps at the edges, in what the API tells it (`F-09`, `F-10`), not in its rules. The ADR 0012 plan for the daemon to load it is not in the code (F-07), so its benefit stops at the API.

## 2. WASM binding

- **What it buys.** The API runs the same Rust the crate tests, with no native module to build per platform (`kernel/bindings/wasm/src/lib.rs:27-30`, `services/api/src/kernel.ts:5`, `:59-60`). CI rebuilds it and fails on any difference (`.github/workflows/ci.yml:83-106`). ADR 0012 records the spike that chose it (`docs/adr/0012-run-daemon-go.md:7-10`).
- **What it costs.** 129 source lines in 2 files, plus 5 committed generated files in `services/api/kernel/` (2496 lines, which include a binary; the figure is a count of line breaks and means little). A pinned `wasm-bindgen` command-line install in CI (`.github/workflows/ci.yml:95-98`) and a build script with a fixed cargo home (`scripts/build-kernel-wasm.sh`).
- **Simpler alternative.** A native Node module (the ADR 0012 spike also built one with napi-rs, `docs/adr/0012-run-daemon-go.md:10`) trades the committed build for a per-platform build. Or a TypeScript port, as in section 1. Untried.
- **What migrating would risk.** `services/api/kernel/` is a trust surface. A native module would break the desktop app's single build per architecture (`apps/desktop/electron-builder.config.mjs:53-77` names the binaries it packs).
- **Verdict.** Keep. Confidence likely. It is the thinnest part of the stack and the committed build is checked against its source.

## 3. TypeSpec contracts and generated code

- **What it buys.** One source for records and routes, generated output committed, and CI that fails on drift (`docs/adr/0005-contracts-typespec.md:7`). Consumers: the API's request validation (`services/api/src/schemas.ts`), the web client (`apps/web/src/api/client.ts`), and schemas embedded in the Go binary (`scripts/generate-runner-schemas.mjs:1-3`). Output: `inputs/contract-consumers.txt`.
- **What it costs.** 9 TypeSpec files (5170 lines) generate 219 committed files (25660 lines), and a further generated 11463-line TypeScript file for the API (`services/api/src/preparation/schema.d.ts`). The command `pnpm spec` runs three steps (`package.json:14`). TypeSpec's versioning and streaming packages are 0.x and pinned (`docs/adr/0005-contracts-typespec.md:10`). The ADR says contracts are generated into four languages. The Python SDK holds only a digest module (`inputs/contract-consumers.txt`, last block). Whether Go and Rust types are generated, or only schemas embedded, I did not confirm.
- **Simpler alternative.** Keep one source and generate only what has a reader. I did not count which of the JSON Schema files the API loads, so I cannot say how many have none. Untried.
- **What migrating would risk.** `spec/` is a trust surface and the generated folder must never be hand-edited. Dropping a generated file that a test or tool reads fails later, not at once.
- **Verdict.** Keep. Confidence likely. One source for three consumers is what ADR 0005 asked for. Pruning is a possible follow-up, not evidenced here.

## 4. Fastify and Postgres API

- **What it buys.** Plain Fastify with schema validation on every request (`docs/adr/0004-backend-fastify.md:10`) and Postgres everywhere (`docs/adr/0006-postgres-everywhere.md:7`). The code that depends on Postgres: a hash-chained `events` table that refuses edits (`services/api/src/db/schema.ts:112-118`, `services/api/src/events.ts:85-92`), a separate writer login (`services/api/src/db/migrations/011-roles.ts:19-21`), triggers on seals, checker history and tenancy tables (`02-inventory.md`, E-6). Route list: `inputs/api-routes.txt`.
- **What it costs.** 33367 non-test lines in 133 files, and 28366 test lines in 189 files. The largest file is `services/api/src/work.ts` and the next is `services/api/src/repos.ts` (`inputs/api-src-file-sizes.txt`). Copies of one rule (F-27, F-37, F-14, F-15). Code with no caller (F-35, F-44). One serial writer for the event chain (F-39). Row-level security, which ADR 0006 names, is not in the code (F-07); separation is by application code and the writer login.
- **Simpler alternative.** Keep Fastify and Postgres and make the modules smaller. Split `work.ts` and `repos.ts`, give each repeated rule one home, and remove what nothing calls. Open pull requests #318 ("Start splitting work.ts: cycle guard and the first three leaves") and #319 ("Document repository and daemon boundaries; move three units out of repos.ts") go in this direction; I have not read them beyond their titles (06). A different store, such as SQLite, would not keep the triggers, the writer login or embedded Postgres tests as they are. Untried, and not recommended by anything I read.
- **What migrating would risk.** A split of `work.ts` should change no behaviour. Behaviour in the claim and decision paths is covered by the API suite, and the suite's harness turns passkeys on (`services/api/test/harness.ts:38`), so a split can pass while the press mode changes. A table drop is a migration with a down-script.
- **Verdict.** Simplify. Confidence likely. The structure is sound (kernel for status, database for events, a writer login), and the cost sits in file size, copies and unused parts.

## 5. Go daemon

- **What it buys.** One Go binary that runs agent CLIs inside a sandbox, checks, signs attestations and keeps an outbox (`docs/adr/0012-run-daemon-go.md:7`). The code that depends on it: sandbox policy (`daemon/internal/runner/sandbox.go:54-82`), the checker setup and hash-before-and-after (`daemon/internal/runner/checker.go:700`, `:1548`), the egress proxy (`daemon/internal/runner/egress_proxy.go:40-72`). ADR 0012 gives the reason for Go: a single binary and a FIPS 140-3 module (`docs/adr/0012-run-daemon-go.md:18`).
- **What it costs.** 29576 non-test lines in 176 files, 21792 test lines, and a Go toolchain and CI job (`.github/workflows/ci.yml:68`). The runner package is the largest (`inputs/daemon-go-files.txt`). Two adapters that never start (F-29). A built trust scan that is not called (F-05). A Go copy of the independence rule that no test compares with the kernel (F-14). Author and checker share one machine and user (F-25). No masking of secrets (F-06).
- **Simpler alternative.** Keep the daemon and trim it: wire or remove the trust scan, say which CLIs are listed and not started, and test the Go family check against the kernel. A TypeScript daemon would remove one language, and would also drop the single-binary and FIPS reasons in ADR 0012. Untried.
- **What migrating would risk.** `daemon/internal/runner/` is a trust surface, and its tests (`daemon/internal/runner/checker_test.go`, `sandbox_test.go`) are the main evidence the sandbox is configured as claimed. A rewrite would have to re-earn each of them.
- **Verdict.** Simplify. Confidence likely. The core is what the product sells. The trim is small and the owner decides which CLIs stay listed.

## 6. React web app

- **What it buys.** The only person-facing surface. ADR 0003 says TypeScript for every UI (`docs/adr/0003-languages-by-layer.md:9`). React and Vite (`apps/web/package.json:32`, `:56`). It reads the session's passkey flag to choose press or passkey (`apps/web/src/lib/decide.ts:241-248`).
- **What it costs.** 76429 non-test lines in 959 files and 25910 test lines in 151 files. Its own copy of the lifecycle mapping (F-42), a drawer that omits custody labels (F-04), routes the web never calls (F-43) and a rule held on the screen only (F-10). No screen says passkeys are off (F-01). I did not scan for dead components.
- **Simpler alternative.** None evidenced. A server-rendered rewrite would be a different product. Untried.
- **What migrating would risk.** The top folder with the most test files is `apps/` (`inputs/test-files-per-top-folder.txt`), and a rewrite would have to carry those tests over.
- **Verdict.** Keep by default, not argued. Confidence likely. The faults found are small and listed; none comes from the choice of React, and I did not weigh React against another framework.

## 7. Electron shell

- **What it buys.** A double-click app that starts the Node control plane, embedded Postgres and the Go daemon together (`docs/desktop.md:3`, `:9-11`). No ADR chose Electron (`inputs/electron-adr-search.txt`: `git grep -il electron docs/adr` finds nothing). The one place that gives reasons is `docs/desktop.md`: the launcher and control plane are Node, and Tauri has no Node runtime (`docs/desktop.md:9-11`).
- **What it costs.** 18316 non-test lines in 27 files and 1963 test lines. A packaging config, ad-hoc signing and a disk-image check (`apps/desktop/electron-builder.config.mjs`, `apps/desktop/verify-dmg.mjs`). No finding in 01 to 03 touches it, and I read its file list and package file, not its source.
- **Simpler alternative.** No desktop shell: the launcher `pnpm cr` already starts the stack (`scripts/cr.mjs`). That drops the double-click install. Untried.
- **What migrating would risk.** Lose the install path for people who do not use a terminal.
- **Verdict.** Keep by default, not argued. Confidence not confirmed: this audit did not read the shell's code, and no ADR records the choice.

## 8. Python tools

- **What it buys.** The repository's own checks run in one CI job: public claims, originality, offline assets, owner decisions, evidence manifest and the command inventory (`.github/workflows/ci.yml:148-177`). ADR 0003 gives Python the "calc SDK" only (`docs/adr/0003-languages-by-layer.md:10`). The SDK in the repository is a digest module (`inputs/contract-consumers.txt`, last block).
- **What it costs.** 34 non-test Python files (7510 lines) and 14 test files under `tools/`. Only some are checks: the count of `check_*.py`, `test_*.py` and the other Python files is in `inputs/ci-jobs-and-tools.txt`. The rest are art and asset builders and generators. A separate `sdk/python` job (`.github/workflows/ci.yml:196`) and a pinned `uv` run for the tools tests.
- **Simpler alternative.** Move the art and asset builders out of `tools/` so the folder holds checks, or leave them and name the split in a README. Rewriting the checks in Node (`tools/*.mjs` already exist) would remove a language and lose tested checks. Untried.
- **What migrating would risk.** CI runs the gates from `.github/workflows/ci.yml`, and `.github/` is a trust surface (`.github/CODEOWNERS`); `tools/` is not on that list. Moving files breaks paths that CI and the docs name.
- **Verdict.** Simplify. Confidence likely. Low priority: nothing found here is a security or correctness fault.

## Whole-stack alternative: one language, TypeScript

The issue's headline question is whether the stack could be much simpler. This section answers it in one place. It is analytical. Nothing was built, run or measured. It is an option with cost and risk, not a proposal to rewrite.

**The option.** Keep Fastify, Postgres and the web app. Port the Rust decision function to TypeScript inside the API. Replace the Go daemon with a TypeScript one. Drop the WASM build.

**Today.** The languages in the repository's code folders are Rust (kernel and WASM binding), TypeScript (API, web, desktop), Go (daemon), Python (tools and a digest SDK), TypeSpec (contracts) and Quint (a lifecycle model). Counts by folder are in `inputs/component-sizes.txt`.

**Languages a change crosses, today and then.**

| Change | Today | After the port |
|---|---|---|
| A lifecycle rule | Rust, the golden table, Quint, the committed WASM build, the TypeScript call site, and Go where the daemon has its own copy (F-14) | TypeScript, the golden table and Quint |
| A new record field | TypeSpec, `pnpm spec`, then TypeScript and, for runner schemas, Go (`scripts/generate-runner-schemas.mjs`) | TypeSpec, `pnpm spec`, TypeScript |
| A new agent runtime | A Go adapter, then the TypeScript lists in the places F-37 names, then the web list | TypeScript adapter and the same lists |

**What it would remove.** The Rust and Go toolchains and their CI jobs (`.github/workflows/ci.yml:57`, `:68`), the rebuild-and-diff job for the WASM (`:83`), and the committed build in `services/api/kernel/`. One test runner instead of three.

**Cost to migrate.** The code to port is the kernel (1278 non-test lines, 975 test lines) and the daemon (29576 non-test lines in 176 files, 21792 test lines in 85 test files). The daemon is the larger part by far. The paths it ports sit in trust surfaces (`kernel/`, `daemon/internal/runner/`, `services/api/kernel/`), so each needs the owner's signature.

**What would be lost.**
- Crate purity. The kernel's crate has no network, clock, randomness or file access by construction (`kernel/src/lib.rs:3-5`). In TypeScript that is a lint rule and a habit.
- The reasons ADR 0012 gives for Go: one binary, a FIPS 140-3 module (`docs/adr/0012-run-daemon-go.md:7`, `:18`), and a measured decision budget for the kernel loaded in the daemon (`:10`, `:13`). The daemon does not load the kernel today (F-07), so only the first two apply now.
- The shared digest vectors that make Rust, Go, TypeScript and Python agree byte for byte (`docs/adr/0005-contracts-typespec.md:10`). A port would keep them only for the languages that remain, such as the Python SDK.
- The trust-surface tests. The daemon's sandbox, checker and egress tests (`daemon/internal/runner/sandbox_test.go`, `checker_test.go`, `egress_proxy_test.go`) and the kernel's golden table and unit tests are most of the evidence that the controls are configured as claimed. A port would have to re-earn each of them. Even today they show that controls are configured, not that they work (`03-threat-model-recheck.md`, area 2).
- ADR 0003, which chose a language per layer (`docs/adr/0003-languages-by-layer.md:6-10`).

**What I did not assess.** Whether Node can do every operating-system step the Go runner does (bubblewrap and macOS sandbox launch, process groups, cgroups, file locks). Not confirmed. This is the main unknown and would need a spike before anyone relied on this option.

**Verdict.** Not recommended on the evidence I have, and not ruled out. The costs the audit found are copies of rules, unbuilt parts and file size, and they would travel with a port: a TypeScript daemon would still need its own copy of the independence rule unless the kernel moved into the same process, and that is the one real gain. If the owner wants fewer languages, the nearest step is smaller: leave the kernel in Rust, and test that the Go family check agrees with it (F-14). Confidence likely, as analysis only.

## What this ledger does not say

- It does not say any component should be rewritten. It does not compare cost to benefit with a number. It rests on size counts, on the ADRs, and on the findings.
- It does not cover `packs/`, `design/`, `bench/`, `site/` and `.nuclear/`, which hold most of the lines in the repository (`inputs/lines-per-top-folder.txt`) and were not part of the request trace.
