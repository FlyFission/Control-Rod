# Quick Risk: agent plugin for the blind check

## Selected mode

- **Mode:** Quick
- **Why this mode:** the change adds instruction files, manifests, docs and one test. No trust surface, contract, dependency or runtime path changes. A record exists because the two skill files say what an author's agent may do without asking, which AGENTS.md rule 1 names ("what an agent may do on its own").

---

## Change

- Slug: agent-plugin-blind-check
- PR / issue: #300, closes #299
- Owner: Ben Huffer (decision owner). Drafted by Claude Code after his message of 2026-12-03 in his Claude thread about spotify/portal-ai-plugins: "Yeah, let's dig into that more and potentially push a PR with the true value adds on Control Rod." Which ideas counted as value adds, and every boundary below, are the authoring agent's choices and are open to the owner.
- Date: 2026-12-03
- Summary: three parts.
  - A pattern note on spotify/portal-ai-plugins (Apache-2.0, commit `aa252eb`), listed in `docs/patterns/README.md`.
  - A preview plugin for Claude Code and Codex, `plugins/controlrod/`, with a `check` skill and a `doctor` skill that drive the existing `controlrod` command, plus one marketplace file per host at the repository root.
  - `tools/test_agent_plugin.py`, and wording in `README.md`, `docs/quickstart-check.md` and `docs/status.md`.

## Scope

- Affected files/configs/docs: `docs/patterns/portal-ai-plugins.md` (new), `docs/patterns/README.md` (one line), `plugins/controlrod/` (new: two manifests, two skills, a Cursor rule `.cursor/rules/controlrod-check.mdc`, a README), `.claude-plugin/marketplace.json` (new), `.agents/plugins/marketplace.json` (new), `tools/test_agent_plugin.py` (new), `README.md` (three lines), `docs/quickstart-check.md` (one section), `docs/status.md` (one line), this record.
- Controlled items touched: none under CODEOWNERS.
  - Not touched: `policies/`, `tests/redteam/`, `.github/`, `kernel/`, `services/api/kernel/`, `spec/`, `docs/adr/`, `daemon/internal/runner/`, `scripts/`, `packages/check-action/action.yml`, `services/api/src/auth.ts`.
- User-visible behavior changed? yes/no: yes. A person can add this repository to Claude Code or Codex as a plugin source, or copy `.cursor/rules/controlrod-check.mdc` into a Cursor workspace, and ask their agent for a blind check.
- Dependency/model/API/prompt/tool permission changed? yes/no: yes, prompts only. Two skill files and one agent-requested Cursor rule (`alwaysApply: false`) are new instructions that an agent outside Control Rod loads. No dependency, model, API or tool permission changes, and nothing changes for agents that Control Rod launches (governed launches load no user plugins or skills: `ClaudeIsolationArgs` in `daemon/internal/runner/sandbox.go`).
- Release or rollback posture changed? yes/no: no

## What the skills let an agent do on its own

These are the authority boundaries this record covers. Each is an instruction in a skill file or Cursor rule. None is enforced by Control Rod, and an agent can ignore an instruction.

| # | Boundary | Where |
|---|---|---|
| B1 | May run read-only commands without asking: `controlrod version`, `controlrod runtimes`, `git rev-parse --show-toplevel`, `git status --short`. | `doctor` skill, steps 1 to 3; `check` skill, steps 1 and 2; Cursor rule `controlrod-check.mdc`, Readiness check |
| B2 | May not start a check until the person has seen the author, checker, range and full criteria and said yes. An earlier go-ahead does not count. | `check` skill, rule 1 and step 4; Cursor rule `controlrod-check.mdc`, Rules and Running a blind check step 3 |
| B3 | May not write criteria at all. It asks the person for them or offers an empty template for the person to fill in, and passes the person's words unchanged. Prefers a criteria file read from `origin/<base>`, with the resolved commit shown in the plan. (Changed after review of #300: an earlier draft let the agent draft criteria for approval, which conflicts with AGENTS.md rule 2.) | `check` skill, rule 2 and step 3; Cursor rule `controlrod-check.mdc`, Rules and Running a blind check step 2 |
| B4 | One check per diff. No rerun with a different checker, softer criteria or a smaller range. A new check is allowed after agreed fixes are committed, with the same criteria. One retry of the identical command is allowed only when the command errored with no `outcome` (stderr message, no JSON), reported as a retry. Only the template's flags are passed; any other flag is shown in the plan, and `--diff` only on the person's request. | `check` skill, rule 3, steps 3, 5 and 6; Cursor rule `controlrod-check.mdc`, Rules and Running a blind check steps 4 and 5 |
| B5 | Reports the outcome and findings unchanged, and may not call the branch approved, signed off or ready to merge. A refusal is reported and not worked around. | `check` skill, rule 4 and step 6; Cursor rule `controlrod-check.mdc`, Rules and Running a blind check step 5 |
| B6 | May not install, build, update or sign in to anything, ask for a token or key, edit a criteria file, or merge, push, open or approve a pull request. | both skills, Boundaries; Cursor rule `controlrod-check.mdc`, Boundaries |

What holds even if the agent ignores all of the above, because `controlrod check` enforces it: the checker comes from a different vendor family than the declared author, the checker receives only the diff and the criteria, and `--criteria-ref` reads the criteria from the base branch. What does not hold: the declared author runtime is unverified, so an agent could name a false author to get a same-vendor checker. The check's own output marks the author as caller-declared.

## Quick-mode screen

| Question | Answer |
|---|---|
| Consequence if wrong | A person trusts a standalone check more than it deserves: the author's agent shaped the criteria, or reran until it passed, and reported a pass. No governed package, signature or record is affected, and the check output never claims a person accepted anything. |
| Reversibility | Instant in the repository: revert the commits. A person who already installed the plugin keeps their copy until they update or remove it. |
| Detectability | Moderate. The test catches stale flags, stale subcommands and manifest drift. Nothing detects an agent ignoring a rule; the person sees the plan before the run and the raw result after it. |
| Exposure | People who choose to install a plugin marked preview. Nothing inside Control Rod loads it. |
| Uncertainty | Low for the Claude Code packaging (validated and installed locally). High for Codex (not run), Cursor (not run in live Cursor), and for how closely agents follow the rules (no eval run). All are stated in `docs/status.md` and `plugins/controlrod/README.md`. |
| Why Quick is enough | The plugin adds no capability. Everything it describes, a person or agent could already do by typing `controlrod check`. It narrows what a well-behaved agent does around that command, and the limits of that are stated to the user in the plugin README and the quickstart. |

## Required proof

- Command/check/eval to run: six checks.
  - `python -m pytest -q tools/test_agent_plugin.py`, plus a mutation check that a made-up flag and subcommand fail it;
  - `claude plugin validate --strict` on the plugin and on the repository root;
  - the repository checks in the `gates` job that read docs and public wording;
  - a six-word run comparison of the new text against the donor files;
  - `git diff origin/main...HEAD --stat` over the CODEOWNERS paths;
  - `python -I <nuclear-grade>/tools/ng.py validate --strict-custody` on this record.
- Expected result: one per check.
  - 8 tests passed at the first commit (10 after #300 review fixes; 14 after #527 Cursor rule packaging; see proof.md), and the mutation fails the two tests that read flags and subcommands;
  - both validations pass;
  - every repository check passes;
  - no shared six-word run of prose beyond names and the URL;
  - no diff under the trust surfaces;
  - the record validates.
- Evidence link/location: `proof.md` and `evidence/`.

## Critical-action self-check

- Exact target: the paths in Scope.
- Expected result: `git diff origin/main...HEAD --stat` shows only those paths.
- Stop condition: any edit under a CODEOWNERS path, any skill step that runs a state-changing command without the person's yes, or any public sentence that presents an unverified install as working.

## Escalation check

Move up to Standard if the plugin gains a hook, a script, an MCP server or any program of its own; if a skill is allowed to start a check, install anything or write a file without asking; if Control Rod itself starts loading the plugin; or if a standalone check started this way is ever treated as an acceptance. None of these is in this change.

## Exit criteria

- Every path this change touches is named above and none is a trust surface.
- The boundaries B1 to B6 match the skill files and Cursor rule as merged.
- What is unverified is stated in `docs/status.md` and in `proof.md`.
- The owner's open questions in the pattern note (rows 3, 8 and 10) stay open.

## Required links

[Proof](proof.md), [pattern note](../../../docs/patterns/portal-ai-plugins.md), [check skill](../../../plugins/controlrod/skills/check/SKILL.md), [doctor skill](../../../plugins/controlrod/skills/doctor/SKILL.md), [Cursor rule](../../../plugins/controlrod/.cursor/rules/controlrod-check.mdc), [checks](evidence/checks.txt), [wording comparison](evidence/ngram-check.txt), [trust-surface diff](evidence/trust-surface-diff.txt).

## Source-lineage note

Original Nuclear-grade template inspired by public ideas on software test documentation, verification, work records, and keeping the approved version under control, mapped in `docs/00-standards-foundation/source-map.md` and `docs/01-field-guide/source-to-concept-crosswalk.md`. No compliance claim is made.
