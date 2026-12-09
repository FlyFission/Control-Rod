# 02. Inventory

This is a self-check written by an AI agent from the code at commit `f0e238ba`. It is not an independent review.

## Summary

- Five lists: duplicated state (D), abstractions with no implementation (U), dead or stub paths (X), inconsistent enforcement (E), and mismatches between the web app and the API (W). Every item cites `path:line`, a test name, or a command output saved under `inputs/`.
- The biggest item is E-1. With `CONTROLROD_PASSKEYS` unset, which is the default, a person's press stands in for a passkey on accept, release and most of the 21 administrative commands that are marked `direct` (E-1 lists the ones that still ask: choosing signing policies, sealing the chain and the independence override; SCRAM was not read). The README, `docs/getting-started.md` and `docs/threat-model.md` describe a passkey on those steps. No document outside code comments names the variable.
- The three questions Task 1 left open are settled from code: E-3 (an attestation is skipped when the verdict arrives only as `verification.json`), E-2 (a server flag stands in for the kernel's "signed" fact when passkeys are off) and E-8 (author and checker on one daemon share more than the vendor-family rule).
- Two safety rules for Safety and Material grade work are held only on the screen or only for signed decisions (E-4, E-5).
- Several modules and folders exist with no production caller: three whole TypeScript modules, 12 of 29 workbench tables, four placeholder folders, two agent CLIs that are listed but never started (U-1 to U-5, X-1 to X-4).
- Late additions, confirmed in code on 2026-12-07: E-9 (dependencies gate only the claim), E-10 and E-11 (presets that take a step with no person, and the author's own agent as checker under a policy), U-6 (a setting nothing reads) and U-7 (three ADR decisions with nothing in code).
- Limits: the dead-code scans are word matches, not a type-aware analysis. They undercount dead code and can overcount (a name used through a string is missed). Nothing was run.

## How the lists were built

- Every count comes from a command whose output is in `inputs/`. The command is the first line of each file. Scripts are printed at the end of their files.
- A finding says "confirmed in code" when I read the lines that do it. It says "not confirmed" when I looked and could not settle it, and it says what I looked at.
- Severity, confidence and effort use the scales in `README.md`.
- No test was run. A test named here was read, not executed.

## List 1. Duplicated state

The same fact stored or worked out in more than one place.

### D-1. The provider-name alias table is copied four times in TypeScript

- **Where.** `services/api/src/work.ts:916-923` (`runtimeName`), `services/api/src/run-attestation.ts:45-53` (`harnessName`), `services/api/src/checker-attempts.ts:71-79` (`checkerRuntime`), `services/api/src/terminal-status.ts:86-93` (`runtimeName`). The daemon has its own list of provider names for the same runtime (`daemon/internal/runner/adapter_agy.go:63`). Output: `inputs/runtime-lists.txt`.
- **How they differ.** `harnessName` knows `opencode`; the other three do not. `checkerRuntime` maps `any` to `unassigned` and cuts the name at 80 characters (`services/api/src/checker-attempts.ts:73`, `:78`).
- **Why it matters.** A new alias added to one copy changes claim-time independence (`work.ts`), the counted-provider test (`services/api/src/run-attestation.ts:55-62`) or the checker history, and not the others.
- **Test.** I found none that makes the four agree. `services/api/test/kernel-boundary.test.ts:38` ("gives the API and the kernel the same answer for every pair of runtimes") covers the family table, not these aliases.
- Severity low. Confidence confirmed in code. Effort S.

### D-2. "Which runtimes exist" is written in six places

- **Where.** The daemon registry (`daemon/internal/runner/adapter.go:263-273`). The API's runnable, checker and checkout lists (`services/api/src/runtimes.ts:30`, `:33`, `:54`). The lane-to-runtime table (`services/api/src/disclosure.ts:26-32`). The counted-provider test (`services/api/src/run-attestation.ts:55-62`). The vendor-family table, one file for the API, kernel and daemon (`daemon/internal/runner/models.json`, read at `services/api/src/vendor-families.ts:13-17`). The web list (`apps/web/src/lib/agents.ts:35-41`).
- **How they differ.** OpenCode is in the daemon registry but never started (U-3), is `runnable: false` in the web list, is admitted by the public and internal lanes (`services/api/src/disclosure.ts:27-28`), and is excluded from counted providers (`services/api/src/run-attestation.ts:56-58`).
- **Test.** The family table is pinned in one place (`daemon/internal/runner/families_test.go:10`, `:51`; `services/api/test/kernel-boundary.test.ts:28`). I found no test that compares the other lists with each other.
- Severity low. Confidence confirmed in code. Effort M.

### D-3. Independence is worked out in five places

- **Where.** At claim by runtime name (`services/api/src/work.ts:916-923`, `pickChecker` at `:938-947`). At completion by vendor family in the kernel (`kernel/src/transition.rs:135-147`, `:236-258`). A third copy "for the record only" (`services/api/src/work.ts:959-962`, `services/api/src/vendor-families.ts:50-55`). A fourth in Go for the standalone check (`daemon/internal/runner/check.go:54-72`) and a fifth name, `distinctFamily`, in `services/api/src/runtimes.ts:64-66`.
- **Test.** The API and kernel agree for every pair of ten providers (`services/api/test/kernel-boundary.test.ts:38`). The Go copy is checked against the table (`daemon/internal/runner/check_test.go:17`, `TestDistinctFamilyEnforcesIndependentVendors`). I found no test that compares the Go copy with the kernel.
- **Effect of drift.** A pair that passes claim by name but fails the kernel by family costs a run and ends refused. The reverse would not be caught at claim.
- Severity medium. Confidence confirmed in code. Effort M.

### D-4. The passkeys-off rule is decided at six sites

- **Where.** `services/api/src/work.ts:4140`, `:4252`; `services/api/src/admin.ts:484`, `:519`, `:917`, `:964`; reported to the browser at `services/api/src/app.ts:425`. Output: `inputs/passkeys-sites.txt`.
- **Why it matters.** Each site decides what a press is worth. There is no single policy object. A new command copies one of the six patterns.
- Severity medium. Confidence confirmed in code. Effort M.

### D-5. The lifecycle table exists in five forms; the web copy is not tied to the rest

- **Where.** The Rust `decide()` (`kernel/src/transition.rs:264-361`). The golden table (`kernel/tests/transition_table.rs:170`, `kernel/tests/transition-table.tsv`). The WASM build, checked by CI (`.github/workflows/ci.yml:100-109`). The Quint model, checked by CI (`.github/workflows/ci.yml:190-194`, `models/package-lifecycle.qnt`). The web board's own mapping from status and pre-check outcome to a column or step (`apps/web/src/lib/board.ts:25-29`).
- **Gap.** CI ties the first four together. I found no CI step or test that compares the web mapping with the kernel table. Searched: the job steps listed by `grep -n "name:" .github/workflows/ci.yml`.
- Severity low. Confidence likely. Effort S.

### D-6. A pre-check's outcome lives in four records

- **Where.** The `verifications` row, the `checker_attempts` row, the run body (`attestation_verified`, `attestation_reason`) and the event. `subjectOf` chooses which one governs for the person's view (`services/api/src/work.ts:603-645`; helpers `governingDecisive`, `governingVerification`, `latestVerification` at `:622-634`). The comments there give the rule: "A pass counts only for this revision", "A fail stays", "A later inconclusive attempt does not replace either one".
- **Why it matters.** Five readers apply that rule. A change to one rule must reach all of them. I read `subjectOf` and not every reader.
- **Test.** The sticky-fail and revision cases have tests (`services/api/test/checker-attempts.test.ts:486`, `:909`, `:930`).
- Severity medium. Confidence likely. Effort M.

### D-7. A decision is stored twice and nothing compares the copies

- **Where.** The `decisions` row (`services/api/src/work.ts:4297-4314`) and the `decision.<kind>` event that carries its digest (`services/api/src/work.ts:4352-4358`). The application login may update or delete `decisions` (`services/api/src/db/migrations/011-roles.ts:19-21`). The offline bundle carries events only (`01-request-trace.md`, hop 10).
- **What checks the chain.** `verifyChain` recomputes hashes and links and nothing else (`services/api/src/events.ts:268-284`; served at `services/api/src/app.ts:1183-1186`). `verifySemanticInvariants` (`services/api/src/events.ts:227`) checks sequence, time order and actor shape, and is called only from a test (X-2).
- **Not confirmed.** Whether any code compares a `decisions` row with its event. Searched: `git grep -n "decision\." services/api/src` for readers of the event type, and `events.ts`.
- Severity medium. Confidence likely. Effort M.

## List 2. Abstractions with no implementation

Things that are named, documented or built as a shell, with no working part behind them.

### U-1. Cedar authority and "floors" are named everywhere and built nowhere

- **Evidence.** The kernel's crate comment says "Cedar authority ... arrive in Phase 1" (`kernel/src/lib.rs:8-9`). ADR 0008 is "Accepted" (`docs/adr/0008-authorization-cedar.md:3`). `policies/README.md` is three lines. The threat model names "Cedar floors" and a kernel that "denies on any evaluation error" (`docs/threat-model.md:33`, `:36`).
- **Code.** A search for `cedar|tessera|rekor|opentimestamps|rfc 3161` in code and contracts finds one hit, the crate comment (`inputs/unbuilt-controls-search.txt`). The kernel has no policy evaluator. The reason codes `NotImplemented` and `PolicyError` are never produced by `decide()` (`inputs/kernel-reason-and-action-use.txt`; `undecided()` at `kernel/src/decision.rs:70` is called only by its own test at `:79-82`).
- **What stands in.** `decide()` is a Rust `match` that ends in a refusal (`kernel/src/transition.rs:361`). Authority is checked in the API (`services/api/src/authority.ts:76-108`, `services/api/src/work.ts:4261-4263`).
- Severity medium (the documents promise a layer that is not there). Confidence confirmed in code. Effort L to build, S to reword.

### U-2. Four top-level folders hold one README each

- **Folders.** `deploy/`, `runtimes/`, `policies/`, `connectors/` (`inputs/placeholder-folders.txt`; 3 to 6 lines each).
- **Notes.** `runtimes/README.md` says "Agent runtime adapters ... Phase 2" while the adapters live in `daemon/internal/runner/` (`daemon/internal/runner/adapter.go:263-273`). `policies/` is a listed trust surface (`.github/CODEOWNERS`, `/policies/`) with nothing in it to review.
- Severity low. Confidence confirmed in code. Effort S.

### U-3. Two agent CLIs are listed and never started

- **Where.** OpenCode and Oh My Pi return a non-empty `ConfinementGap`, so the daemon detects them and never starts them (`daemon/internal/runner/adapter_opencode.go:11-13`, `daemon/internal/runner/adapter_omp.go:15-17`, `daemon/internal/runner/daemon.go:543-552`). The web list marks OpenCode `runnable: false` (`apps/web/src/lib/agents.ts:40`).
- **Where it still leaks into the API.** The public and internal lanes admit `opencode` (`services/api/src/disclosure.ts:27-28`). The card-terminal and usage code name it (`apps/web/src/components/card-terminal-model.ts:93`, `apps/web/src/lib/usage-limits.ts:13`).
- **Also platform-gated.** Antigravity and Grok are confined on macOS only (`daemon/internal/runner/adapter_agy.go:37-42`, `daemon/internal/runner/adapter_grok.go:45-50`).
- Severity low. Confidence confirmed in code. Effort S.

### U-4. Twelve of 29 workbench tables have no production reader or writer

- **Where.** `services/api/src/workbench.ts:16-46` names 29 kinds, each with a table from migration `010-workbench.ts`. Output: `inputs/workbench-kinds-usage.txt`. Twelve kinds are named by no production code, as a kind or as a table: `exploration`, `source_manifest`, `promotion`, `attempt_set`, `selection`, `isolation_attestation`, `controlled_record` and the five Capital Projects hooks (`project_deliverable`, `deliverable_revision`, `interface_record`, `flow_edge_ref`, `phase_gate`). The code comment calls the last five "identity only" (`services/api/src/workbench.ts:14`).
- **Tests.** Each of the twelve is named by one test file, which reads as a database-level test of the table (`inputs/workbench-kinds-usage.txt`, `test=` column). I did not read those tests.
- **Cost.** Each table carries triggers and foreign keys (`services/api/src/db/migrations/010-workbench.ts:145-146`).
- Severity low. Confidence likely (word match). Effort S to M.

### U-5. `required_custody` is written and shown, and never enforced

- **Where.** The server writes `required_custody: { decisive_evidence_generated_by: "verifier", preparer_may_present: false }` into every draft (`services/api/src/work.ts:3886`). The web shows it (`apps/web/src/features/case/CasePage.tsx:358-359`). No code under `services/api/src` or `kernel/` reads it (`git grep -n "decisive_evidence_generated_by\|preparer_may_present\|required_custody" -- services/api/src kernel`: one hit, the write).
- **Effect.** The threat model's control "decisive evidence from the verifier" (`docs/threat-model.md:27`) is a label on the card. The evidence list a checker sends has its custody fields accepted after a schema check only (`services/api/src/work.ts:3961`). When none is sent, the server writes one item that names the checker as the generator (`services/api/src/work.ts:3986-4003`).
- Severity medium. Confidence confirmed in code. Effort M.

### U-6. The "When should we check with you?" setting is stored and shown, and no decision reads it

- **Where.** The setup page asks "When should we check with you?" (`apps/web/src/pages/Setup.tsx:103`). The server stores the answer as `check_in` (`services/api/src/setup.ts:25`, `:42`, `:112`). Output: `inputs/adr-code-search.txt` (the `check_in|checkIn` search): in `services/api/src`, the only hits are `setup.ts` and the workflow-spec field `checkIn` (`services/api/src/workflow-spec.ts:101`, `:579`, `:906`). `services/api/src/work.ts` has no hit, so the claim, release and decision paths do not read it.
- **What the screen says.** Two of the three choices are marked "not built yet" (`apps/web/src/lib/agents.ts:167`, `:174`, `:187-188`; `apps/web/src/pages/AgentsRoster.tsx:85`). The default choice, "At the start and before merge", has `today: true` (`apps/web/src/lib/agents.ts:172`) and its text says cards stop "where What needs your passkey says" (`:171`). That is the signing policy (E-10), not this setting.
- **Effect.** Choosing a different answer changes only what the page and the roster show. The screen discloses this for the two unbuilt choices. It does not say that the default choice is also a label. Not confirmed: whether the web's council-flow drawing reads it for anything beyond display (`apps/web/src/lib/councilFlow.ts:111-114`, `:281`, `:352` read it; I did not trace further).
- Severity low. Confidence confirmed in code (for the server). Effort S (say so, or remove the question).

### U-7. Three ADR decisions name parts that are not in the code

- **What the ADRs say.** ADR 0007: durable workflows run on DBOS (`docs/adr/0007-workflows-dbos.md:7`). ADR 0012: the daemon loads the kernel through wazero (`docs/adr/0012-run-daemon-go.md:7`, `:10`, `:13`). ADR 0006: row-level security on `org_id` with a forced policy (`docs/adr/0006-postgres-everywhere.md:7`). All three are "Accepted" (`inputs/adr-status.txt`).
- **What the code has.** A search of `services`, `daemon`, `apps`, `kernel`, `spec`, `package.json` and `pnpm-lock.yaml` for `dbos` finds nothing. A search of `daemon`, `services`, `kernel` and `apps` for `wazero` finds nothing. A search of `services`, `daemon` and `kernel` for "row level security", "force row", `pg_has_role` and `app.org_id` finds nothing (`inputs/adr-code-search.txt`). The only code mentions are red-team case text in `tests/redteam/catalog.yaml:94` and `:141`.
- **What stands in.** The daemon does not load the kernel. It has its own Go family check (D-3). Organization separation is by application code and by the separate writer login (`services/api/src/db/migrations/011-roles.ts:19-21`), not by row-level security. Workflows in the code are the workflow-spec and routes files (`services/api/src/workflow-spec.ts`, `services/api/src/workflow-routes.ts`), not a DBOS runtime. I did not read those files in full to say what they do.
- **Limit.** A word search of tracked files. A dependency under another name, or a policy written in a migration with other words, would be missed. I read `011-roles.ts` and no other migration for this.
- Severity medium (accepted decisions describe controls that are not there; the same kind of gap as U-1). Confidence confirmed in code for the searches, likely for the reading. Effort S to say so in the ADR index (a trust surface, proposed only), M to build.

## List 3. Dead or stub paths

Exported or built, and not called by running code. Method: word matches over tracked files (`inputs/unused-exports-api.txt`, `inputs/unused-exports-go.txt`, `inputs/unimported-api-modules.txt`).

Counts from `inputs/unused-exports-api.txt`: 220 exported TypeScript values in `services/api/src` have no user in another production file. Of these, 74 are named nowhere else, 146 are named only by tests, and 27 are migration down-scripts and table lists that tests use. A word match counts a name in a comment or a same-named symbol elsewhere as a use, so the true figure is higher.

### X-1. Three whole modules have no production importer

- `services/api/src/anchors.ts` (363 lines): pure checks that a quoted anchor exists in a snapshot; header cites pattern PL3 and `spec/anchors.tsp`. Imported only by `services/api/test/anchors.test.ts`.
- `services/api/src/evidence.ts` (186 lines): evidence dimensions and readiness answers. Its header says it is "the single place the API derives answers until" the kernel takes the rules (`services/api/src/evidence.ts:1-8`). Imported only by `services/api/test/evidence.test.ts`.
- `services/api/src/decision-kinds.ts` (50 lines): a versioned reading of old decision kinds into plan kinds, with `spec/mappings/decision-kinds-v1.json`. Imported only by a dynamic import in `services/api/test/app.test.ts:302`.
- Output: `inputs/unimported-api-modules.txt` (the other two entries there are the server entry point and the verify command, which are entry points).
- Severity low. Confidence confirmed in code. Effort S to remove or wire.

### X-2. Exported values with no production caller worth naming

- `services/api/src/outfall.ts:174`, `:194`, `:219` (`recordVerdict`, `issueClearance`, `recordApplication`): pure functions that build records and store nothing. Only `freezeWorkspace` in the same file is used (`services/api/src/repos.ts:25`, `:1915`). Test: `services/api/test/wave3-outfall.test.ts`.
- `services/api/src/events.ts:227` `verifySemanticInvariants`: test-only (`services/api/test/wave3-outfall.test.ts:72`).
- `services/api/src/disclosure.ts:38` `admitsDecidingChecker`: its comment calls it the "deciding-checker floor". Test-only. The live lane check is `admitted()` at `services/api/src/work.ts:2110` and `:2279`.
- `services/api/src/runtimes.ts:72` `verifyO6CheckerQuorum`: the quorum check for Safety grade (two distinct checker families). Test-only.
- `services/api/src/context-profile.ts:28` `TRUST_SURFACE_PATHS`: unused. The comment above it says "this rule has nothing to read yet and is not applied" (`:22-27`).
- `services/api/src/auth.ts:340` `assertionVerify`: named nowhere else. (`auth.ts` is a trust surface; read, not edited.)
- `services/api/src/preparation/grants.ts:37` `issuePreparationGrant`: "Internal approved-coordinator seam only. No route creates grants or runs" (`:36`). Called by tests only (`services/api/test/preparation-grants.test.ts:19`). The threat model says the same (`docs/threat-model.md:54`).
- `services/api/src/tenancy.ts:122` `createOrganization`, `:275` `enrollMachine`, `:292` `recordOwner`, `:317` `recordCreationMarking`: test-only.
- Severity low. Confidence confirmed in code for the ones named. Effort S each.

### X-3. Repository trust scan and store in the daemon are not wired in

- `ScanCodeBearingResources` (`daemon/internal/runner/repo_trust.go:84`) and the `TrustStore` (`:192-262`) are called only by `daemon/internal/runner/repo_trust_test.go`. `git grep -n "ScanCodeBearingResources"` and `git grep -n "NewTrustStore" -- daemon ':!*_test.go'` show only the definitions. The scan lists repo-local hooks, skills and MCP files such as `.mcp.json` and `.claude/hooks` (`daemon/internal/runner/repo_trust.go:19-31`).
- This is the control that would address the open row in `docs/threat-model.md:38` (instruction files in a workspace). It exists as code and is not used.
- Severity medium (a built control that does not run). Confidence confirmed in code. Effort S to wire, M to design the prompt to a person.

### X-4. Kernel actions: none are unused

- All ten kernel actions have an API call site (`inputs/decide-call-sites.txt`; the five human actions go through `HUMAN_ACTIONS`, `services/api/src/work.ts:4067-4073`). `inputs/kernel-reason-and-action-use.txt` lists the reason codes: `Allowed` is produced by `allow()`, and `NotImplemented` and `PolicyError` are never produced (U-1).
- Severity low. Confidence confirmed in code. Effort S.

## List 4. Inconsistent enforcement

A rule enforced on one path and not on another.

### E-1. Passkeys are off by default; the documents say a passkey signs

- **Code.** `passkeysOn()` is true only when `CONTROLROD_PASSKEYS` equals `on` (`services/api/src/passkeys.ts:8-10`). The header comment records an owner decision dated 2026-12-02 to defer passkeys (`:1-6`). Nothing in `scripts/`, the launcher or the desktop app sets it (`inputs/passkeys-sites.txt`, last section).
- **What a press now does.** Release and accept: `pressed` is true for a signed-in human with no assertion (`services/api/src/work.ts:4252`). Administrative commands: a `direct` command takes a press unless passkeys are on or an assertion arrived (`services/api/src/admin.ts:917-920`). `inputs/admin-command-signatures.txt` lists 39 commands: 21 are `direct`, 15 `press-or-sign`, 3 `none`.
- **What still needs a passkey with passkeys off.** Choosing a project's or the default signing policy and a signing preset on project creation (`services/api/src/admin.ts:481`, `:543`, `:578`). Sealing the chain (`services/api/src/admin.ts:787`). SCRAM pull, review and restart hand the assertion to `services/api/src/scram.ts`; I did not read whether that file requires it. The independence override, because the kernel never lets the policy flag stand in for it (`kernel/src/transition.rs:270`, `services/api/src/work.ts:3231-3243`). Signing in.
- **What the documents say.** README: "by default your passkey signs every acceptance" (`README.md:12`) and "you sign each accept before the work is handed over" (`README.md:30`). `docs/getting-started.md:54` lists accepting, person verification, enrolling people and passkeys, qualifications, policy, declassification, SCRAM review and restart, runtime pins and daemon keys as passkey steps. `docs/threat-model.md:30` says "Only passkey signatures over record digests count". `docs/threat-model.md:31` lists the same steps as passkey steps. `docs/threat-model.md:44` says a press "cannot take a passkey step, because the passkey is the barrier".
- **Tests.** The API test harness sets `CONTROLROD_PASSKEYS` to `on` (`services/api/test/harness.ts:38`), so most tests exercise the passkey mode. The press mode has four tests (`services/api/test/passkeys-off.test.ts:101`, `:109`, `:118`, `:137`).
- **User-facing.** The browser reads the session flag to choose the press path (`apps/web/src/lib/decide.ts:241-248`). I found no screen text that tells the person passkeys are off (searched `deferred` and `passkeysDeferred` in `apps/web/src`, non-test).
- Severity high (a reader is told something untrue about the default). Confidence confirmed in code. Effort S to say it in the documents, M to turn it back on by default.

### E-2. A server flag stands in for the kernel's "signed" fact (Task 1 question 2, settled)

- **Code.** With passkeys off, `pressed` becomes `policy_signed: true` in the kernel request (`services/api/src/work.ts:4252`, `:4283`). That makes the `Unsigned` refusal unreachable for release and accept (`kernel/src/transition.rs:270-278`). The stored decision has empty assertion fields and no `signing_policy` (`services/api/src/work.ts:4297`; test `services/api/test/passkeys-off.test.ts:118-135`, the last two assertions).
- **Kernel comment.** The field is documented as set "only from that stored, verified record" of the owner's policy (`kernel/src/transition.rs:193-196`). The API also sets it for a press. The kernel cannot tell the two apart.
- **What the record keeps.** The `decision.<kind>` event does not say whether the step was a press or a passkey (`services/api/src/work.ts:4352-4358`; only a policy adds `signing_policy`). A receipt built from a bundle reports `passkeyVerified: false` for every acceptance and says "per-decision WebAuthn assertion not in bundle" (`services/api/src/pr-receipt.ts:198`, `:513`). So a receipt cannot tell a press from a passkey acceptance.
- **A policy that asks for a passkey is also met by a press.** In the decision path `byPolicy` is false when the step's mode is `passkey`, so `pressed` is true whenever passkeys are off (`services/api/src/work.ts:4252`, `services/api/src/signing-policy.ts:183-187`). Detail and the missing test: `03-threat-model-recheck.md`, row 7. Read, not run.
- **The owner's recorded decision.** The header comment of `services/api/src/passkeys.ts:2-4` says that until `CONTROLROD_PASSKEYS=on`, a press "stands in wherever a passkey was asked for" (decision dated 2026-12-02). So a press meeting a policy's passkey step is what that decision says, not an accident. The conflict is with `docs/threat-model.md:31` and `:44`, which describe a passkey step. That is E-1's root cause: one decision and its missing documentation.
- **Compare with the docs.** E-1.
- Severity medium. Confidence confirmed in code. Effort M (record the mode on the decision and event).

### E-3. An attestation is checked only when the verdict is sent as a field (Task 1 question 1, settled)

- **Code.** The attestation check runs only when `counting` is true, and `counting` is `body.verification != null || body.criterion_results !== undefined` (`services/api/src/work.ts:3626-3628`). If the completion carries the verdict only as an `out/verification.json` file, `counting` is false, the check is skipped, and `finishPreCheck` reads the file instead (`services/api/src/work.ts:3941-3949`). The record then lacks `attestation_verified` (`services/api/src/work.ts:4018`). Nothing requires that field: the kernel does not read it (`docs/adr/0022-run-attestation.md:21`, `:33`) and I found no other reader (`git grep -n attestation_verified -- services apps`).
- **The honest daemon covers it.** The daemon sends both the field and the file (`daemon/internal/runner/daemon.go:2292-2297`). The gap is for a client that holds the daemon bearer token and a claim, which can claim a pre-check and finish it without the signing key.
- **Test.** The attestation tests send the field (`services/api/test/run-attestation.test.ts:211-253`, "does not count a Codex pre-check with no attestation"). I found no test that sends the file alone. Searched `verification.json` under `services/api/test`.
- **Why it matters.** The attestation is the check that an enrolled daemon key signed the checker's executable, model and workspace hashes. For a file-only completion that check does not happen.
- Not run. Whether the schema or the daemon blocks a file-only completion earlier is not confirmed; I read `applyCompletion` (`services/api/src/work.ts:3547-3705`) and `finishPreCheck`.
- **A second gap, same function.** The flag is written onto the run's own record, not onto the verification record. `applyCompletion` copies the run body into a new object `finished` and sets `attestation_verified` on that copy (`services/api/src/work.ts:3603`, `:3651`, `:3661`). It then calls `finishPreCheck` with the original `row` (`:3704`), and `finishPreCheck` reads `row.body.attestation_verified` (`:4018`). Nothing writes the flag onto `row.body` first (the only writers are `:3651` and `:3661`; `takeReceipt` at `:2507-2513` touches only `receipt`). So by reading, the verification record never carries `attestation_verified: true`, whether the verdict came as a field or a file. The schema says the server sets it on the record (`services/api/src/preparation/schema.d.ts:3437`). The existing test reads the run's body, not the verification record (`services/api/test/run-attestation.test.ts:253`). Read, not run. Nothing reads the field (above), so the effect is a record that does not say what the server found.
- Severity medium for the skip, low for the missing flag. Confidence: the skip is confirmed in code; the exploit path was not run and an earlier block was not ruled out; the missing flag is likely (read, not run). Effort S (treat a file verdict as counting; read the flag from `finished`).

### E-4. The hardware-key rule for Safety and Material work applies only to a signed decision

- **Code.** `requireHardwareKey` is called only when an assertion came with the decision (`services/api/src/work.ts:4263`). It refuses a credential that the hardware floor does not admit (`services/api/src/authority.ts:133-140`). The action list refuses a person who holds no hardware key (`services/api/src/work.ts:4152-4153`). The write path does not repeat that check for a press.
- **Effect.** With passkeys off, a qualified person's press on Safety or Material work passes `requireAuthority` and never meets the hardware-key floor, if the request is sent to the API directly. The screen would not offer the button.
- Not run. I did not trace every route that reaches `decideTx`.
- Severity medium. Confidence likely. Effort S.

### E-5. The person-verification rule for Safety and Material is on the screen only

- **Code.** The web removes Accept when no passing person verification covers the work (`apps/web/src/lib/board.ts:105-116`). The comment says so: "This block is screen-only: the server still allows the accept until the kernel guard D-4 is signed" (`:109`).
- **Server.** `decideTx` does not read person verifications (`git grep -n "person_verifications\|personVerif" -- services/api/src` finds readers only in `person-verification.ts` and `app.ts`).
- Severity medium. The README scale (`README.md:27`) keeps high for a person shown or signing something untrue, or data leaving its lane. Here the rule is missing for a qualified person who already holds the credential that sends the request (a session, or the command-line token, row 6 of `03-threat-model-recheck.md`), the same shape as E-3 and E-4. The scale is applied the same way to all three. Confidence confirmed in code. Effort M (kernel change, a trust surface).

### E-6. Database guards are uneven

- **Guarded.** `events` cannot be updated or deleted (`services/api/src/db/schema.ts:118`). `chain_seals` is frozen (`services/api/src/db/migrations/016-chain-seals.ts:16`). Checker history is frozen and cannot be truncated (`services/api/src/db/migrations/020-checker-attempts.ts:37`, `services/api/src/db/migrations/022-checker-no-truncate.ts:4-8`). Tenancy and workbench tables use `lifecycle_guard` or `tenancy_append_only` (`services/api/src/db/migrations/009-tenancy.ts:219-227`, `services/api/src/db/migrations/010-workbench.ts:145-146`).
- **Not guarded.** `packages`, `runs`, `outputs`, `verifications` and `decisions` have one trigger each, and it only refuses an unaware writer, with a comment "it grants no lifecycle authority" (`services/api/src/db/migrations/006-compatibility.ts:1-19`). The application login may update and delete them (`services/api/src/db/migrations/011-roles.ts:19-21`). Output: `inputs/db-guards.txt`.
- **Effect.** The kernel guards status changes only for calls that pass through API code. A direct write by the application login is not stopped by the database.
- Severity medium. Confidence confirmed in code. Effort M.

### E-7. The sandbox attestation accepts "not run"

- **Code.** A probe result of `not-run` is accepted (`services/api/src/run-attestation.ts:258-260`). The endpoint field must say the endpoint was not enforced (`:261-263`). ADR 0021 asks for a probe inside every run (`docs/adr/0021-native-cli-sandboxes.md:35`), and its header says "Proposed and conditional" (`:3`).
- Severity medium. Confidence confirmed in code. Effort M.

### E-8. Author and checker on one daemon share more than the vendor-family rule (Task 1 question 3, settled as far as code allows)

- **Separated.** Each run has its own folder (`daemon/internal/runner/workspace.go:103-113`). A checker runs under `/var/tmp/controlrod-checker-<uid>`, outside the daemon home and outside the instruction-file walk (`daemon/internal/runner/checker.go:239-262`; tests `daemon/internal/runner/checker_test.go:610`, `:649`). A checker gets the deliverable read-only and hashes it before and after (`daemon/internal/runner/checker.go:700`; tests `daemon/internal/runner/checker_test.go:252`, `:277`). On Linux the login folder is overlaid per run (`daemon/internal/runner/checker_test.go:486`, `TestLoginOverlayIsPerRun`). A macOS Codex checker gets a disposable copy of the login home (`daemon/internal/runner/adapter_codex.go:225-258`). Antigravity and Grok get a per-run home (`daemon/internal/runner/adapter_agy.go:168-190`, `daemon/internal/runner/adapter_grok.go:324-329`). A run folder is removed once the completion is in the outbox (`daemon/internal/runner/daemon.go:1684-1689`).
- **Shared.** The same machine and the same OS user: the checker root is keyed by the user id only (`daemon/internal/runner/checker.go:248`). For Claude and Codex, `HOME` is unchanged, so the real login folders are read by absolute path (`daemon/internal/runner/checker.go:239-241`; `RunHome` is set only for Antigravity and Grok, `daemon/internal/runner/runtime.go:410-411`). The daemon's token and signing key sit in its home (`docs/daemon.md:142`); runs are denied that folder (`daemon/internal/runner/sandbox.go:135-136`). Several jobs run at once (`daemon/cmd/controlrod/main.go:86`, default 3; `daemon/internal/runner/daemon.go:312`).
- **Not confirmed.** Whether one run can read another run's folder under `/var/tmp` on macOS when two runs overlap. I read the profile tests (`daemon/internal/runner/checker_test.go:394`, `:452`) and not the profile text. Separation of author and checker is by vendor family and per-run folder, not by machine.
- Severity medium. Confidence likely. Effort L to separate by machine, S to say so plainly.

### E-9. Package dependencies gate only a daemon's claim of a queued author run

- **Code.** `dependenciesReady` says a package may start when every package it depends on is accepted (`services/api/src/work.ts:1083-1095`). It is used in three places: the list of sources a job transmits, which the disclosure gate reads (`services/api/src/work.ts:342`, inside `transmittedSources` at `:330`), the files copied into a job (`:1802`) and the claim gate, which applies only to an author run on a package in `released` (`:2082-2085`). A package already `in-work` skips the gate (`:2085`). Output: `inputs/adr-code-search.txt`.
- **Not checked.** Release and accept go through `decideTx` (`services/api/src/work.ts:4232-4290`), which does not call it. The kernel's request has no dependency field, and a search of `kernel/src` for "depend" finds only "independence" wording (`kernel/src/decision.rs:24`, `kernel/src/transition.rs:12-13`, `:20`, `:68`). So a person can release or accept a package whose upstream package is not accepted.
- **What the person sees.** The wait is drawn only in the office figures view: a queued author run on a released package, with the unaccepted dependencies named (`services/api/src/figures.ts:214-216`, `:386-387`). I searched `apps/web/src` for the wait text and did not read every page; not confirmed that no other screen shows it.
- **Test.** Not looked for. Not confirmed.
- Severity low. Confidence confirmed in code. Effort S to M (decide whether release or accept should refuse).

### E-10. Two signing presets take a step with no person (by design, and written in the README)

- **Code.** The presets are `light` (release and accept `auto`), `balanced` (release `auto`, accept `passkey`) and `everything` (`services/api/src/signing-policy.ts:43-47`). `balanced` is the preset the create form offers (`:57`). At intake, `autoDecide(.., "release")` runs for each new draft (`services/api/src/work.ts:3908-3911`). After a passing pre-check, `autoDecide(.., "accept")` runs (`:4061-4062`). `autoDecide` does nothing unless the governing policy sets that step to `auto` (`:4201-4205`), and then calls `decideTx` as a `system` actor (`:4222`), which the kernel treats as covered by a signed policy (`:4250`, `:4283`).
- **Limits on it.** A policy covers only routine work: not Nuclear-grade, not safety or other high-consequence work, and only on the public and internal lanes (`services/api/src/signing-policy.ts:19-22`, `:127-141`). The policy is signed by the owner once with a passkey (`:11-13`), even with passkeys off (E-1, `services/api/src/admin.ts:481`, `:543`, `:578`). It stops applying when that passkey is revoked (`services/api/src/work.ts:4256-4257`).
- **What the documents say.** `README.md:30` states both: under Balanced a card starts on its own, and under Light a pass is accepted on its own, without a passkey.
- **Why it is listed.** A package can pass from intake to accepted with no person acting on that package, under Light. The record carries the policy copy (`services/api/src/work.ts:4288-4290`). See E-11 for the part the README does not state.
- Severity low (disclosed, owner-chosen, scoped). Confidence confirmed in code. Effort S (none needed beyond E-11).

### E-11. Under a policy that releases on its own, the author's own agent may be the checker

- **Code.** `policySameAgentCheck` returns the project's own signed policy when the card is not high-consequence and `policyReleasesNow` is true, which needs release set to `auto` (`services/api/src/work.ts:3062-3073`, `services/api/src/signing-policy.ts:195-199`). At claim, if the owner's chosen checker is the author's runtime and that policy exists, `pickChecker` honours it (`services/api/src/work.ts:938-942`, `:2159-2160`). At completion, `owner_override_verified` is sent to the kernel as `Boolean(override) || samePolicy !== null` (`:3970`, `:4033`), so the kernel's different-family rule is met by a server-computed flag (compare E-2). The record still says the runtime was shared and names the policy (`:3968-3969`).
- **Effect.** Under Light, release and accept are both `auto` (E-10) and the checker may be the author's own agent. A routine package can then pass with no person and no check by a different vendor. Under Balanced the same-agent check is possible too (release is `auto`), and a person still signs the accept.
- **What the documents say.** `docs/threat-model.md:27` says the verifier baseline must differ from the author. `README.md:136` calls the cross-vendor blind check "On by default". I found no statement in `README.md`, `docs/getting-started.md` or `docs/threat-model.md` that a signed policy can lift it (searched for "own vendor", "same vendor", "same agent"). The UI text in `apps/web/src/lib/councilFlow.ts:250` ("Never ... own vendor") was not read for whether it covers this.
- **Test.** Not looked for. Not confirmed. Not run.
- Severity medium. Confidence confirmed in code. Effort S to say so, M to refuse it under `auto` accept.

## List 5. Web and API mismatches

### W-1. The review drawer does not show a pre-check's own evidence list (confirmed)

- **Drawer.** The "Check result" section shows who checked, the method, scope drift and the findings (`apps/web/src/features/board/BoardReviewDrawer.tsx:535-560`). It never reads `pre.evidence`.
- **Case page.** The case page lists each evidence item with who generated, selected and presented it, and which axes are not separated (`apps/web/src/features/case/CasePage.tsx:377-395`, `:417`).
- **Effect.** A person who decides from the drawer does not see custody labels the case page shows. When a checker sends no evidence, the one item they would see is a server-written line (`services/api/src/work.ts:3986-4003`).
- Severity medium. Confidence confirmed in code. Effort S.

### W-2. Screen-only rule for Safety and Material accept

See E-5. The web hides Accept (`apps/web/src/lib/board.ts:105-116`); the API does not refuse.

### W-3. No web control to ask for a recheck or to create a recheck override

- **API.** `POST /packages/:id/checks` (`services/api/src/app.ts:854`), `POST /packages/:id/recheck-overrides/options` (`:859`) and `POST /packages/:id/recheck-overrides` (`:878`).
- **Web.** The checker history shows attempts and existing overrides and has no button (`apps/web/src/components/CheckerHistory.tsx:6-50`). No call to these three routes is in `apps/web/src` outside tests (`git grep -n "recheck-overrides\|/checks" -- apps/web/src ':!*.test.*'`).
- **Effect.** The sticky-fail rule (`services/api/src/checker-attempts.ts:269-292`) is reachable from the web only as a message that a fail still stands. Clearing it needs the API.
- Severity low. Confidence confirmed in code. Effort M.

### W-4. API routes the web never calls

- Output: `inputs/web-api-route-match.txt`. The matcher sees only `apps/web/src/api/client.ts`, so most of its "not called" lines are calls made from other web files (for example the workflow routes, called from `apps/web/src/lib/workflowApi.ts`). After checking by hand, four routes have no web caller: `GET /events/verify` (`services/api/src/app.ts:1183`), `GET /runs` (`:1063`), `POST /packages/:id/checks` and the recheck-override routes (W-3).
- **Effect.** The web cannot ask the server to verify the event chain. The Records page relies on seal views (`apps/web/src/pages/Records.tsx:12-19`).
- **Other direction.** Every web call the matcher saw matches a registered route. The two it flagged are query-string artifacts of the matcher.
- Severity low. Confidence likely. Effort S.

### W-5. The screen and the API disagree about OpenCode

- The web says OpenCode is not runnable (`apps/web/src/lib/agents.ts:40`). The API admits it on two lanes (`services/api/src/disclosure.ts:27-28`). The daemon never starts it (U-3).
- Severity low. Confidence confirmed in code. Effort S.

## Counts used

| Statement | Source |
|---|---|
| 220 / 74 / 146 exported TypeScript values | `inputs/unused-exports-api.txt` |
| 26 exported Go functions named by no other production file | `inputs/unused-exports-go.txt` (word match; the file explains how comments count) |
| 3 modules with no non-test importer (plus 2 entry points) | `inputs/unimported-api-modules.txt` |
| 12 of 29 workbench kinds unused | `inputs/workbench-kinds-usage.txt` |
| 39 administrative commands: 21 direct, 15 press-or-sign, 3 none | `inputs/admin-command-signatures.txt` |
| 2 of 26 red-team cases active | `inputs/redteam-status.txt` |

## Not done

- No type-aware dead-code tool was run (JS dependencies are not installed).
- Rust and Go were scanned by word match only for exported functions in `daemon/`. The kernel is small and was read by hand.
- The web app's 1,100 files were searched for the specific items above, not scanned for dead components.
