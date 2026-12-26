# Quick Proof: flag helper scripts the superpowers and pocock packs do not ship

## Proof summary

- Change slug: flag-unshipped-scripts
- Proof owner: Ben Huffer (review pending); evidence run by Claude Code (2026-12-07)
- Date/time: 2026-12-07
- Risk record: [`risk.md`](risk.md)

## Claim proven

- The six skills in `risk.md` carry `scripts-not-shipped` and a note naming the missing files, and the existing warning text shows them.
- No other skill in the two packs names a helper file that the pack lacks, other than inline examples.
- The hash-pinned packs still verify.

## Method

- `grep` over `packs/workflows/{superpowers,pocock}/reference` for `scripts/` paths and for `.sh .js .mjs .cjs .py .html .json .ts` names, each hit read in context.
- `node scripts/generate-workflow-packs.mjs --check` and `node --test scripts/test/workflow-packs.test.mjs`.
- API tests `workflow-spec`, `workflow-real-pack`, `workflow-brief`, `workbench`, `dependencies` (`CONTROLROD_TEST_PG_DIR=/opt/homebrew/opt/postgresql@17/bin`, `--maxWorkers=3`), API typecheck, and the full web test run.
- New tests: a table-driven warning test over all six skills, in both packs' presets; a test that fails if the flagged set changes or a flagged skill has no note.
- Environment: macOS, Node with pnpm 10.28, branch `flag-unshipped-scripts` from `claude/project-thread-h3tbun` at `8afe7ca6`.
- Evidence generated, selected and captured by Claude Code; output trimmed to its last lines in `evidence/checks.txt`. The same agent chose the files and the checks; the maintainer's review is the independent check.

## Result

- Status: pass
- Actual result: all commands passed (`evidence/checks.txt`). Two existing tests assumed stock presets give no `skill_need_unmet` warning; they now look only at the blocks they add (API `workflow-spec.test.ts`, web `workflowSpec.test.ts`).
- Evidence link or artifact path: `evidence/checks.txt`.
- Gaps: web `tsc --noEmit` reports errors in `src/pages/Subscriptions.tsx` that this change does not touch; not run on the base.

## Required links

- Related PR: #329 (stacked on #293); change record in [risk](risk.md).
- Changed files: see [risk](risk.md#scope).
- If AI-assisted: written by Claude Code.

## Exit criteria

- The evidence matches the claim in `risk.md` directly.
- The result status is stated plainly, and each gap has a next action.

## Source-lineage note

Original Nuclear-grade template inspired by public ideas on software test documentation, verification, work records, and keeping the approved version under control, mapped in `docs/00-standards-foundation/source-map.md` and `docs/01-field-guide/source-to-concept-crosswalk.md`. No compliance claim is made.
