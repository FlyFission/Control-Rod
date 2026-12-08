# 06. Target architecture and roadmap

This is a self-check by one AI agent reading code at commit `f0e238ba`. It is not an independent review. Nothing was run or prototyped. The roadmap is a set of options with cost and risk. It is not a plan the owner has agreed to, and it commits no one to a rewrite.

## Summary

- The target is the current architecture with the "simplify" verdicts from `05-keep-simplify-replace-remove.md` applied: a smaller API in clearer modules, a daemon with its unused parts wired or named, and a tools folder that holds checks. The kernel, the WASM build, the contracts, the web app and the desktop shell stay as they are.
- The roadmap has 18 items. Seven pull requests are already open and are listed first as started. I have not read them and say nothing about their contents beyond their titles.
- R-1 is small and needs no signature: say that passkeys are off by default (F-01). R-2 is the regression test and fix for the file-only attestation gap (F-02), and it is the first item that needs the owner's signature, because the proposed red-team case goes under `tests/redteam/`.
- Trust-surface paths are those in `.github/CODEOWNERS`. An item that touches one says which. The signature is the owner's to give. Nothing in this folder says it was given.
- Every finding in `04-findings.md` appears in an item below or is named in "Decisions for the owner".

## Target architecture

The shape stays the same. The changes are inside the boxes.

```
 Browser or Electron shell  (keep)
            |
            v
 Fastify API  (simplify: smaller modules, one home per rule)
   |   |   |
   |   |   +--> Postgres: events, seals, writer login  (keep; add guards, below)
   |   +------> kernel via WASM: decide()  (keep)
   +----------> Go daemon  (simplify)  --> agent CLIs in their sandboxes
 Python tools  (simplify: checks only)   TypeSpec  (keep)
```

What changes if the simplify verdicts are applied, and nothing else:

1. **API.** `work.ts` and `repos.ts` become several modules, each with one job (open pull requests #318 and #319 are under way). The rules that exist in several copies get one home each: the provider aliases and the runtime lists (F-27, F-37), the passkeys-off rule (F-15) and independence (F-14, with a test that the Go copy agrees with the kernel). Modules and tables with no caller are removed or wired (F-35, F-44).
2. **Daemon.** The repository trust scan is wired or removed (F-05). CLIs that are listed and never started are named as such in the lane table and the web list (F-29). The Go family check is tested against the kernel.
3. **Records.** A decision records whether it was a press or a passkey (F-11), and the database refuses edits to decisions and verifications (F-12).
4. **Documents.** The documents say what is built and what is planned: passkeys off by default, no Cedar, no witness, ADR parts not in code (F-01, F-20, F-21, F-07).
5. **Tools.** Checks stay in `tools/`. The art and asset builders move out or are named as a group.

What is not in the target: a rewrite of any component, a new language, a new store, a Cedar evaluator or a witness service. Those are options in "Decisions for the owner", with cost and risk, and nothing here picks one.

## Already started

These are open pull requests, not merged. I have not read them. Their titles, from `gh pr view`, are all this folder says. None is claimed to close any finding in `04-findings.md`.

| Pull request | Issue | Title |
|---|---|---|
| #317 | #119 | Repair a hand-deleted checkout's stale git registration, safely |
| #318 | #121 | Start splitting work.ts: cycle guard and the first three leaves |
| #319 | #122 | Document repository and daemon boundaries; move three units out of repos.ts |
| #323 | #123 | Known failures: guard the test database, repair the phase 3 browser test, add a cross-browser smoke test |
| #324 | #133 | Web app makes no third-party requests by default: bundled fonts, opt-in map tiles, two checks |
| #325 | #125 | Provider capability matrix generated from the adapter registry, and a Gemini CLI research note |
| #326 | #126 | Pin dependency gating and write up the orchestration decision |

Items below that edit `services/api/src/work.ts` will conflict with #318 if they land first. Order them after it merges, or expect rebases.

## How to read an item

- **Closes.** The finding ids in `04-findings.md`.
- **Tests before and after.** What to write first and see fail or pin, and what should pass after. All are proposals.
- **Effort.** S, M or L, as in `README.md`.
- **Signature.** Whether the item touches a path in `.github/CODEOWNERS`, and which. Also, `AGENTS.md` rule 1 asks for a change record where a change touches decisions or the signing policy (`AGENTS.md:7`); the owner says which items need one.
- **Options.** Each with cost and risk. None is a commitment.

## Roadmap

### R-1. Say that passkeys are off by default

- **Closes.** F-01.
- **Tests before and after.** Before: a claims check (proposed) is expected to fail today on `README.md:12` and `README.md:30`-style statements that a passkey signs every accept, with no mention of the default. A web test that expects a notice when the session's `passkeys` flag is false; it is expected to fail today. After: both pass.
- **Effort.** S.
- **Signature.** None by path: `README.md`, `docs/getting-started.md`, `docs/threat-model.md` and `apps/web/` are not in `.github/CODEOWNERS`. The wording is the owner's.
- **Options.** (a) Reword the documents and add a screen notice (S; risk: public wording changes). (b) Turn passkeys on by default again (M; risk: the owner deferred them on 2026-12-02, `services/api/src/passkeys.ts:1-6`, and press flows in `services/api/test/passkeys-off.test.ts` would change). Both can be done.

### R-2. Close the file-only attestation gap (first item that needs the owner's signature)

- **Closes.** F-02, F-40 (read the flag from the finished run body, or write it onto the record; test in the same file).
- **Tests before and after.** Before: an API test that completes a pre-check with `out/verification.json` alone and no attestation (red-team case P-4, proposed); it should show whether the completion counts today. This was read, not run. After: the completion does not count without an attestation.
- **Effort.** S for the code (treat a file verdict as counting, `services/api/src/work.ts:3626-3628`).
- **Signature.** Yes for the red-team case: it is a change under `tests/redteam/`. The code change is in `services/api/src/work.ts`, which is not on the CODEOWNERS list. A client-side fix in the daemon would touch `daemon/internal/runner/`, which is. The change reaches the path that decides what counts as a check, so the owner may choose to treat all of it as a signed change. `AGENTS.md:7` asks for a change record where a change touches how work gets approved, signed or trusted; whether what counts as a check is that is the owner's call.
- **Options.** (a) Count a file verdict as `counting` (S; risk: a daemon that sends only the file starts to be held to the attestation, which is the point). (b) Refuse a completion that carries a verdict only as a file (S; risk: breaks any client that relies on it; none found).

### R-3. Decide what a press is worth where a policy asks for a passkey

- **Closes.** F-09. Touches F-15.
- **Tests before and after.** Before: red-team case P-1 (proposed) and an API test with passkeys off and a policy that sets a step to `passkey`. It should show a press passing today. After: the owner's choice holds.
- **Effort.** M.
- **Signature.** Yes for P-1 (`tests/redteam/`). A change in `services/api/src/work.ts:4252` is not on the list, but it touches decisions and the signing policy, and `AGENTS.md:7` asks for a change record there. If the owner wants the kernel to tell a press from a policy, that is `kernel/`, `spec/` and a rebuild of `services/api/kernel/`, all listed.
- **Options.** (a) Say in the threat model and the policy screen that, with passkeys off, a press meets a step the policy sets to `passkey`, which is what the recorded deferral says (S; risk: the policy's meaning weakens while passkeys are off). (b) Refuse the press when the policy's step is `passkey` (S to M; risk: a person with passkeys off cannot take a step their policy names). (c) Pass the kernel a separate fact for a press (M; trust-surface change).

### R-4. Record press versus passkey on every decision

- **Closes.** F-11.
- **Tests before and after.** Before: a test that a press leaves a record that cannot be told from an empty passkey record (it does today). After: the row and event carry a mode, and a receipt built from the bundle reports it.
- **Effort.** M.
- **Signature.** Yes if the field is added to the decision record contract (`spec/`); the event shape and the receipt are in `services/api/src/`, not listed.
- **Options.** (a) Add `mode` to the row and the event (M; risk: old bundles lack it, so a verifier must handle absence). (b) Derive it from empty assertion fields (S; risk: a derived fact is easy to break).

### R-5. Hardware-key and person-verification rules on the server

- **Closes.** F-22, F-10.
- **Tests before and after.** Before: red-team cases P-2 and P-3 (proposed). Post accept directly to the API for Safety or Material work without a hardware key (P-2) and without person verification (P-3). They should show today's behaviour. After: refused.
- **Effort.** S for the hardware-key check in `services/api/src/work.ts:4263`. M for person verification, which the code comment says waits for a kernel guard (`apps/web/src/lib/board.ts:109`).
- **Signature.** Yes: P-2 and P-3 (`tests/redteam/`), and for person verification `kernel/`, the table `kernel/tests/transition-table.tsv`, `spec/` if a request field is added, and `services/api/kernel/`.
- **Options.** (a) Do both on the server in API code (M; risk: the kernel stays unaware, as with other server facts). (b) Add the guard to the kernel (M; risk: a trust-surface change and a rebuild).

### R-6. Same-agent check under a policy that accepts on its own

- **Closes.** F-03.
- **Tests before and after.** Before: an API test that, under Light, a pass checked by the author's own agent is accepted with no person. After: the owner's choice holds.
- **Effort.** S to M.
- **Signature.** None by path (`services/api/src/work.ts`). `AGENTS.md` rule 1 may ask for a change record, since it touches the signing policy.
- **Options.** (a) Refuse a same-agent check when accept is `auto` (S; risk: Light projects with one installed agent can no longer pass on their own). (b) Allow it and say so in the README and on the card (S; risk: a weaker reading of "cross-vendor check, on by default", `README.md:136`). (c) Keep as is and reword the threat model row 3 (S).

### R-7. Database guards on decisions and verifications

- **Closes.** F-12, F-24.
- **Tests before and after.** Before: red-team case P-6 (proposed) and a migration test; both show an update succeeding today. After: the application login's update or delete is refused. A test that compares each `decisions` row with its event.
- **Effort.** M.
- **Signature.** Yes for P-6 (`tests/redteam/`). The migration is under `services/api/src/db/migrations/`, not listed.
- **Options.** (a) A trigger per table (M; risk: the writer login's legitimate updates must be listed first). (b) Remove update and delete rights for the login on those tables (M; risk: any code path that updates them breaks, so each must be found).

### R-8. Mask secrets in stored logs; tighten the terminal environment

- **Closes.** F-06, F-41.
- **Tests before and after.** Before: red-team cases P-10 and P-11 (proposed). After: a key-shaped string is masked in the stored log and event; the terminal's environment holds only listed names.
- **Effort.** S for a masking pass on stored logs, M for an allowlist in the terminal.
- **Signature.** Yes for P-10 and P-11. The masking code is a trust-surface change if it lives in `daemon/internal/runner/`, and not if it sits in API storage.
- **Options.** (a) Mask at the API on store (S; risk: the daemon's local copy is not masked). (b) Mask in the daemon before upload (M; risk: trust-surface change, and a pattern list to maintain).

### R-9. Sandbox attestation: `not-run` and first-use keys

- **Closes.** F-13, F-19.
- **Tests before and after.** Before: an API test that an attestation with a `not-run` probe counts today; a test of a key presented after the first. After: a `not-run` probe does not count for a counted provider, or the owner records that it does.
- **Effort.** M.
- **Signature.** ADR 0021 and 0022 text is under `docs/adr/` (listed), and they are "Proposed". The API change is in `services/api/src/run-attestation.ts`, not listed.
- **Options.** (a) Refuse `not-run` (M; risk: hosts that cannot probe stop counting). (b) Accept it and say so in the threat model (S; risk: a weaker control stays).

### R-10. Wire or retire the repository trust scan

- **Closes.** F-05, F-17.
- **Tests before and after.** Before: a Go test that a workspace with `.mcp.json` or `.claude/hooks` starts a run today (red-team case RT-026 is already pending). After: the run stops or asks a person.
- **Effort.** S to wire, M to design the prompt to a person.
- **Signature.** Yes: `daemon/internal/runner/`.
- **Options.** (a) Wire it as a refusal (S; risk: blocks repositories that ship such files for good reason). (b) Wire it as a prompt (M). (c) Delete it (S; risk: the open row stays open with no code behind it).

### R-11. Say what is not built

- **Closes.** F-20, F-21 (the wording part), F-07, F-33, F-28.
- **Tests before and after.** Before: a check (proposed) that fails when an accepted ADR names a dependency absent from code and lockfiles (U-7 in `02-inventory.md` lists three). After: it passes because each is built or marked not built.
- **Effort.** S.
- **Signature.** Yes for ADR text (`docs/adr/`) and for `policies/README.md` (`policies/`). Edits to `docs/threat-model.md` and the README are not listed.
- **Options.** (a) Reword (S; risk: the owner may not want the gaps stated this way). (b) Build Cedar or a witness (L each; risk: weeks of work, new dependencies and new failure modes, and the red-team cases RT-005, RT-021, RT-022 and RT-025 are the tests). Neither is chosen here.

### R-12. One home for each repeated rule

- **Closes.** F-14, F-15, F-27, F-37, F-23.
- **Tests before and after.** Before: tests that feed the Go family check and the kernel the same pairs; a table test over every command that asks for a signature, with passkeys on and off. After: they pass against one source.
- **Effort.** M.
- **Signature.** A Go test under `daemon/internal/runner/` is under a listed path. API changes are not.
- **Options.** (a) Merge the four alias tables into one module (S). (b) Generate the runtime lists from the daemon registry (M; risk: a build step). Order after #318 and #319.

### R-13. Web and API mismatches

- **Closes.** F-04, F-42, F-43, F-38, F-30, F-31, F-29.
- **Tests before and after.** Before: a web test that the drawer shows evidence labels; a test that walks `kernel/tests/transition-table.tsv` against `apps/web/src/lib/board.ts:25-29`; an API test of release and accept with an unaccepted dependency. After: they pass.
- **Effort.** S to M, one at a time.
- **Signature.** None by path.
- **Options.** For dependencies: (a) refuse release or accept (M; risk: blocks work an owner wanted), or (b) show the wait on the card and board (S). For the check-in setting: (a) remove the question (S), or (b) build the other choices (M).

### R-14. Remove or wire code with no caller

- **Closes.** F-35, F-44.
- **Tests before and after.** Before: the full API suite green. After: green with the code gone. A migration test per dropped table.
- **Effort.** S to M.
- **Signature.** None by path, except `policies/` if the placeholder folder goes.
- **Options.** (a) Remove three modules and the test-only exports (S; risk: an owner plan that needs them later). (b) Keep and mark each as planned (S). Do this last, after R-12.

### R-15. Settle the not-confirmed rows

- **Closes.** F-26, F-46, F-47, F-48, F-36 (a decision), F-39 (measure first).
- **Tests before and after.** Before: read the code path named in each row. Then a test that fails closed (egress start), refuses an expired token, ignores a bracket tag in free text, or pins today's behaviour. After: the row's confidence changes.
- **Effort.** S each.
- **Signature.** Egress start is `daemon/internal/runner/` (listed). The others are not.
- **Options.** For the event-chain lock: measure under load before any change, because nothing was measured here (L if a change follows).

### R-16. Separate author and checker by more than the family rule

- **Closes.** F-25.
- **Tests before and after.** Before: red-team cases P-8 and P-9 (proposed), per seat and per OS. After: denied on every seat.
- **Effort.** S to say it plainly in the threat model; L to separate by machine or OS user.
- **Signature.** Yes: `daemon/internal/runner/` and `tests/redteam/`.
- **Options.** (a) Say so (S). (b) A separate OS user for checkers (L; risk: install and permission complexity on macOS). (c) A separate machine (L; risk: cost, and the product is one-machine by design today).

### R-17. Missing tests that pin what is already true

- **Closes.** F-08, F-32, F-34, F-18.
- **Tests before and after.** Before: none exist. Add API tests for an author's edited criteria (RT-001), for output names (P-5), for a repeated press (P-13) and the token read from each seat (P-9). After: they pass on today's code, or show a fault to add to this table.
- **Effort.** S each.
- **Signature.** Yes for the red-team cases (`tests/redteam/`).
- **Options.** Add as API tests only (no signature), or as catalog cases (signature, and the catalog says each case must keep failing).

### R-18. Decide what "decisive evidence from the verifier" means

- **Closes.** F-16, F-45.
- **Tests before and after.** Before: a test that a checker's evidence item whose generator is not the verifier is accepted today. After: refused or flagged, or the threat-model row is reworded.
- **Effort.** M.
- **Signature.** None by path if done in API code; `spec/` if the evidence contract changes.
- **Options.** (a) Enforce `required_custody` at completion (M; risk: refuses evidence from existing checkers). (b) Reword the row to say it is a label (S).

## Decisions for the owner

These are the places the code cannot settle a question and I did not choose.

1. Should a press ever stand in for a policy's passkey step (R-3)?
2. Should release or accept refuse an unaccepted dependency (R-13)?
3. Should Light allow the author's own agent as checker (R-6)?
4. Build Cedar or a witness, or state they are planned (R-11)? Each is L.
5. Is a repository used across lanes in scope (`docs/threat-model.md:46`)? Red-team case P-12 is proposed.
6. Is a server that signs the daemon's job in scope (F-36; a compromised host is out of scope at `docs/threat-model.md:50`)?

## Order

1. R-1 now. It needs no signature.
2. R-2, the first item that needs a signature, because the gap lets a check count without its attestation and the fix is small.
3. R-3 to R-5 next. They close the medium rows nearest the approval path and need decisions.
4. R-6 to R-11 after #318 and #319 merge, to avoid conflicts in `work.ts`.
5. R-12 to R-18 as capacity allows. R-14 last.

## Not done

- No item was built, tested or estimated by a person. Effort is by the README scale and my reading.
- I did not read the seven pull requests. If one closes a finding, the finding stays listed here until the pull request merges and the code is read again.
- No test was run. Every "before" test is a proposal and may behave differently from what a reading predicts.
