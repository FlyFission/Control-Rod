# Quick Risk: keep secrets out of run logs and pull requests

## Selected mode

- **Mode:** Quick
- **Why this mode:** API-only change in `services/api/src` (no CODEOWNERS path, no contract, no dependency). Publishing gains one more refusal, which only stops work leaving the machine.

---

## Change

- Slug: secret-guard
- Owner: Ben Huffer (decision owner); built by Claude Code in the project thread "Protect secrets and recover crashed cards"
- Date: 2026-12-09

## Need

Before strangers install Control Rod, a secret an agent prints or writes must not end up somewhere it can be copied: the stored run log, the screens that show it, or a pull request on GitHub. `docs/threat-model.md` listed "credential masking" as a mitigation, but nothing masked anything.

## Threat model (short)

| Who or what | How a secret leaks | What stops it now |
|---|---|---|
| An agent, by accident | It prints a token, a `.env` file or a key while working (`cat .env`, a failing `curl` with a header, a stack trace). The line is stored in the run log and shown on the card, in screenshots and in exports. | Every log line and event is masked when it arrives, before it is stored. A private key printed over many lines is hidden line by line, also across batches. The log and event reads mask again, which covers logs stored before this change. |
| An agent, by accident | It adds a `.env` file, a private key or a token to the change. Accepting the card would push it to GitHub, often a public repository, where it cannot be taken back. | Publishing refuses a change that adds or edits a file named like a secret file, or adds a line holding a high-confidence secret. Nothing is pushed; the work stays on the local branch, and the card says which file and what kind, never the secret. |
| This computer's own sign-ins | `GH_TOKEN` or an API key from Control Rod's environment shows up in a log or a patch. | Exact values of this process's secret-named variables are masked in logs and refused in pushes, with no format needed. |
| Prompt injection that wants a secret out | An instruction in the repository asks the agent to paste a token into a file. | Same push refusal. Agents still run with the allowlisted environment (ADR 0021), so most sign-ins are never in reach. |

**Not covered, on purpose.** The card terminal is the person's own interactive shell, kept in memory and shown only to them; masking it would garble what they type. Secrets with no known format and no secret-like name (a bare random string) can still pass. Text the agent writes into deliverable files other than the patch is not scanned. Masking is evidence-preserving: digests and ids are never rewritten.

## Design choices

- **Strongest evidence first.** Exact environment values (no false positives), then published vendor token formats and private-key blocks, then secret-named settings (`API_KEY=...`). The last kind only masks logs; it never refuses a push, because test files are full of `password: "testing123"`.
- **Default-allow.** A refused pull request is the only new stop, and it is final for that accepted work (trying again would push the same secret). Example files (`.env.example`, `.env.sample`, `.env.template`) pass; removing a secret file passes; a token already in the repository's history does not block new work.
- **Own code.** Patterns are written from the vendors' public token descriptions. No donor code was copied, so no notice is needed.

## Out of scope

`kernel/`, `policies/`, `spec/`, `.github/`, `tests/redteam/`, `daemon/internal/runner/`: untouched. The daemon's own on-disk outbox keeps raw lines until they are delivered; that stays on the person's machine.

## Exit criteria (detail)

New unit tests for each detector and each false-positive class, publish tests for each refusal and pass case, and run-log tests for storage and read-back pass; API typecheck passes.


## Scope

- Affected files: `services/api/src/secret-mask.ts` (new), `services/api/src/work.ts`, `services/api/src/app.ts`, `services/api/src/run-reads.ts`, `services/api/src/repo-publish.ts`, `docs/threat-model.md`, tests `services/api/test/secret-mask.test.ts` (new), `publish-checkout.test.ts`, `run-log-limits.test.ts`, and this record.
- Not touched: `.github/workflows/`, `policies/`, `tests/redteam/`, `spec/`, `kernel/`, `docs/adr/`, `daemon/internal/runner/`.
- User-visible behavior changed? yes: secrets show as `[secret hidden]` in run logs and events; a card whose accepted change holds a secret says so instead of opening a pull request.
- Dependency/model/API/prompt/tool permission changed? no.
- Release or rollback posture changed? no.

## Quick-mode screen

| Question | Answer |
|---|---|
| Consequence if wrong | Over-masking hides a harmless value in a log (readable in the checkout itself); a false refusal keeps one pull request local, with the file named so the person can open it. Under-masking leaves today's behavior. |
| Reversibility | Instant: revert the commit. |
| Detectability | High: a test for each rule. |
| Exposure | The API on every install. |
| Uncertainty | Low. |
| Why Quick is enough | No trust surface, contract, dependency or public claim changes. |

## Required proof

- Command/check/eval to run: `npx vitest run test/secret-mask.test.ts test/publish-checkout.test.ts test/run-log-limits.test.ts` in services/api, then the whole API suite; API typecheck (`npx tsc --noEmit -p .`).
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
