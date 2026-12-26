# Quick Risk: flag helper scripts the superpowers and pocock packs do not ship

## Selected mode

- **Mode:** Quick
- **Why this mode:** one data file and its tests. No trust surface, contract or dependency changes, and the hash-pinned Markdown is untouched. A record exists because the change decides which skills show a pre-run warning.

## Change

- Slug: flag-unshipped-scripts
- PR / issue: follow-up to #293 (`skill-add-on-packs`); not pushed
- Owner: Ben Huffer (decision owner); drafted by Claude Code, 2026-12-07
- Summary: `packs/workflows/skill-jobs.json` gains the `scripts-not-shipped` need, with a `note` naming the files, on `superpowers` brainstorming, subagent-driven-development, executing-plans and systematic-debugging, and on `pocock` diagnosing-bugs and wizard. Found by grepping the shipped Markdown for `scripts/` paths and for `.sh`, `.js`, `.mjs`, `.cjs`, `.py`, `.html`, `.json`, `.ts` names that no file in the pack matches.

| Pack | Skill | Named in the Markdown, not shipped |
|---|---|---|
| superpowers | brainstorming | `scripts/start-server.sh`, `scripts/stop-server.sh`, `scripts/frame-template.html`, `scripts/helper.js` (visual-companion.md) |
| superpowers | subagent-driven-development | `scripts/task-brief`, `scripts/sdd-workspace`, `scripts/review-package` |
| superpowers | executing-plans | `scripts/task-start`, `scripts/task-done`, and the sibling skill's `sdd-workspace` and `review-package` |
| superpowers | systematic-debugging | `find-polluter.sh`, `condition-based-waiting-example.ts` |
| pocock | diagnosing-bugs | `scripts/hitl-loop.template.sh` |
| pocock | wizard | `template.sh` (also names a `scripts/` folder it would create) |

Not flagged: writing-plans (only `.py` paths inside a sample plan), diagnosing-superpowers (only file names of reports it writes), dispatching-parallel-agents and requesting-code-review (`.ts` names in examples), triage, teach and improve-codebase-architecture (output or example paths), `package.json`-style project files.

## Scope

- Affected files: `packs/workflows/skill-jobs.json`, `services/api/test/workflow-spec.test.ts`, `apps/web/src/lib/workflowSpec.test.ts`, this record.
- Not touched: any file under `packs/workflows/*/reference`, `lock.json`, `pins.json`, CODEOWNERS paths.
- User-visible behavior changed? yes. The stock superpowers and pocock presets, which place several of these skills, now show a `skill_need_unmet` warning before a run. Warnings do not block a run.
- Release or rollback posture changed? no. Revert the commit.

## Quick-mode screen

| Question | Answer |
|---|---|
| Consequence if wrong | A needless or missing warning. Nothing is blocked. |
| Reversibility | Instant. |
| Detectability | High. Tests read the JSON and the warning text. |
| Exposure | Anyone using the stock presets sees the warnings. |
| Uncertainty | Low for the file list (grep of the shipped Markdown); judgment for which mentions are examples. |

## Required proof

`node scripts/generate-workflow-packs.mjs --check`, `node --test scripts/test/workflow-packs.test.mjs`, the workflow API tests, API typecheck, the web tests. See `proof.md`.

## Exit criteria

Each flagged skill has a note naming files that are absent from its pack folder, and no vendored Markdown changed.

## Required links

[Proof](proof.md), [skill jobs](../../../packs/workflows/skill-jobs.json), [workflow spec test](../../../services/api/test/workflow-spec.test.ts).

## Source-lineage note

Original Nuclear-grade template inspired by public ideas on software test documentation, verification, work records, and keeping the approved version under control, mapped in `docs/00-standards-foundation/source-map.md` and `docs/01-field-guide/source-to-concept-crosswalk.md`. No compliance claim is made.
