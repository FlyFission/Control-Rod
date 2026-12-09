# Quick Risk: pick up a card's work after a stopped attempt

## Selected mode

- **Mode:** Quick
- **Why this mode:** API-only change in `services/api/src` (no CODEOWNERS path, no contract). It adds a section to an author brief and only reads the checkout.

---

## Change

- Slug: stopped-attempt
- Owner: Ben Huffer (decision owner); built by Claude Code in the project thread "Protect secrets and recover crashed cards"
- Date: 2026-12-09

## Need

"Recover a card's working copy after a crash." Checked against main first:

- A checkout folder deleted by hand is already repaired (#317, `clearStaleWorktreeRegistration`).
- A run whose daemon died is already settled (`sweepLost`, the daemon's orphan sweep), and an author run that quit with an error or lost contact already runs again once on its own (change record `failure-kinds`).
- Agents cannot commit (shared Git administration is outside the sandbox), so a crashed attempt cannot move the branch.

What was missing: a stopped attempt's half-done edits stay in the checkout, and the next attempt at the same round starts there **without being told**. It can mistake them for finished work or for the person's own, and build on a broken half-change.

## What changes

When an author attempt follows one at the same revision and round that failed, stopped or was lost, its brief gets a short section: what stopped the earlier attempt, in plain words, and the files it left changed (up to 40, then a count; a new folder is listed once). The agent is told to treat them as a draft and that its patch must still hold the whole change.

## Threat model (short)

| Risk | Handling |
|---|---|
| Control Rod destroys work while "recovering" | Nothing is reset, deleted or committed. The checkout is only read. |
| Reading the checkout runs code it planted (a Git filter) | `git status` runs with every configured filter driver switched off (`filterDisableEnv`, the same guard removal checks use); a test proves a planted filter does not run. |
| A planted file name rewrites the next brief | File names are shown in code spans with backticks and control characters replaced, so a name cannot start a new line or heading. |
| Git cannot read the checkout | The section still warns that changes may be there, without a list; the run is never held for it. |

## Out of scope

`daemon/internal/runner/`, `kernel/`, `spec/`, `policies/`, `.github/`, `tests/redteam/`: untouched. No new run states, events or fields.

## Exit criteria (detail)

Unit tests for the section and the Git read, and a run test (a real worktree: first attempt has no section, attempt after a failed one names `app.ts` and `src/half.ts`, leaves out the run folder, and the checkout is unchanged) pass; API typecheck passes.


## Scope

- Affected files: `services/api/src/stopped-attempt.ts` (new), `services/api/src/work.ts`, `services/api/src/repos.ts` (two helpers exported), tests `services/api/test/stopped-attempt.test.ts` (new) and `runs.test.ts`, and this record.
- Not touched: `.github/workflows/`, `policies/`, `tests/redteam/`, `spec/`, `kernel/`, `docs/adr/`, `daemon/internal/runner/`.
- User-visible behavior changed? yes, to the agent: its brief names the stopped attempt's leftover files. Nothing on screen changes.
- Dependency/model/API/prompt/tool permission changed? no.
- Release or rollback posture changed? no.

## Quick-mode screen

| Question | Answer |
|---|---|
| Consequence if wrong | A brief carries one extra section the agent did not need. Nothing in the checkout is changed. |
| Reversibility | Instant: revert the commit. |
| Detectability | High: a test for each rule. |
| Exposure | The API on every install. |
| Uncertainty | Low. |
| Why Quick is enough | No trust surface, contract, dependency or public claim changes. |

## Required proof

- Command/check/eval to run: `npx vitest run test/stopped-attempt.test.ts` and `npx vitest run test/runs.test.ts -t "stopped one"` in services/api, then the whole API suite; API typecheck (`npx tsc --noEmit -p .`).
- Expected result: all pass.
- Evidence link/location: `proof.md`.

## Critical-action self-check

- Exact target: the paths in Scope.
- Stop condition: any edit outside Scope.

## Escalation check

Move up to Standard if this change touches a trust surface or confinement rules. It does not.

## Exit criteria

- Every path this change touches is named in Scope and none is a CODEOWNERS-gated trust surface.
- The checks in Required proof pass and are recorded in `proof.md`.

## Required links

[Proof](proof.md).

## Source-lineage note

Original Nuclear-grade template inspired by public ideas on software test documentation, verification, work records, and keeping the approved version under control, mapped in `docs/00-standards-foundation/source-map.md` and `docs/01-field-guide/source-to-concept-crosswalk.md`. No compliance claim is made.
