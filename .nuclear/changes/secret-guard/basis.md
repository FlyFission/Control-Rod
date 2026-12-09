# Basis: keep secrets out of run logs and pull requests

**Change slug:** `secret-guard`
**Date:** 2026-12-09
**Status:** Built, for owner review.

## Need

Before strangers install Control Rod, a secret an agent prints or writes must not end up somewhere it can be copied: the stored run log, the screens that show it, or a pull request on GitHub. `docs/threat-model.md` listed "credential masking" as a mitigation, but nothing masked anything.

## Threat model (short)

| Who or what | How a secret leaks | What stops it now |
|---|---|---|
| An agent, by accident | It prints a token, a `.env` file or a key while working (`cat .env`, a failing `curl` with a header, a stack trace). The line is stored in the run log and shown on the card, in screenshots and in exports. | Every log line and event is masked when it arrives, before it is stored. The log and event reads mask again, which covers logs stored before this change. |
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

## Exit criteria

New unit tests for each detector and each false-positive class, publish tests for each refusal and pass case, and run-log tests for storage and read-back pass; API typecheck passes.

## Required links

[Basis](basis.md), [verification](verification.md).

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
