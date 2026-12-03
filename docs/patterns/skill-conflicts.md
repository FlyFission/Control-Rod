# Skill conflicts: one skill per job, add-ons on top

> **Provenance.** Source-level reading on 2026-12-03 of every `SKILL.md` in [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) at `e997ac5b9a74eab332d5e9793bb38a38c8cfdd74` (MIT, 26 skills) and of [cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill) at `c1c8a8c1471069fb0e188eeaff69b8e8db6564a8` (MIT, one skill and 13 companion guides), set against the Superpowers and Pocock packs in [skill-workflows.md](skill-workflows.md). Ideas only, in our own words. Nothing from either source is vendored yet.

## The rule

Skill packs disagree. Superpowers, Pocock and Addy Osmani's agent-skills each carry their own test-first rule, debugging method, review format and plan format, and they do not agree (Superpowers throws away code written before its test; the others do not). An agent handed two of them gets two rules for one thing.

So every known skill is tagged with the **job** it does, in [`packs/workflows/skill-jobs.json`](../../packs/workflows/skill-jobs.json):

- **One skill per job per workflow.** Two different skills with the same job in the agent stages of one workflow are an error. The editor marks both blocks and will not save; the API refuses the spec and will not dispatch it. The same skill in two stages is fine.
- **Add-ons have no job.** Security, frontend, API design, performance, accessibility, observability and migration skills cover ground no workflow pack covers, so they layer onto any workflow.
- **Needs warn.** A skill that expects what a Control Rod run does not give (sub-agents inside the run, a person to answer mid-run, pushing or managing worktrees, installing tools, fetching the web) shows a warning naming the gap, the C1 to C5 conflicts of [skill-workflows.md](skill-workflows.md#what-has-to-change-to-run-them-in-control-rod).
- **Unknown skills are not checked.** Custom packs and imports the table does not name pass through as before. An import is matched by its lane id or its upstream URL.
- **Review and Ship never conflict.** Skills parked there do not run.

This also fixed the Pocock Superpowers preset, which placed both parents in full (two test-first rules, two debugging methods, two review formats). It now places only the skills the hybrid's own map picks.

## Where Addy Osmani's agent-skills land

| Job | Superpowers | Pocock | agent-skills |
|---|---|---|---|
| Interview | brainstorming | grilling | interview-me, idea-refine (need a person mid-run) |
| Spec | | to-spec | spec-driven-development |
| Task plan | writing-plans | | planning-and-task-breakdown |
| Build loop | subagent-driven-development | implement | incremental-implementation |
| Test-first rule | test-driven-development | tdd | test-driven-development |
| Debugging | systematic-debugging | diagnosing-bugs | debugging-and-error-recovery |
| Review format | requesting-code-review | code-review | code-review-and-quality |
| ADRs and glossary | | domain-modeling | documentation-and-adrs |
| Skill router | using-superpowers | setup, ask-matt | using-agent-skills (skipped, as using-superpowers is) |
| Git flow | worktrees, finishing a branch | | git-workflow-and-versioning (needs pushing) |

No counterpart, so add-ons: security-and-hardening, api-and-interface-design, frontend-ui-engineering, performance-optimization, accessibility-engineering, observability-and-instrumentation, deprecation-and-migration, code-simplification, ci-cd-and-automation. doubt-driven-development starts a fresh-context sub-agent for every decision; in Control Rod the blind Check stage is that reviewer.

## The security lane

Security is the first add-on lane: agent-skills' **security-and-hardening** at Author (write it safely) and Cloudflare's **security-audit** at Check (look for real trust-boundary breaks). They do different jobs and do not conflict.

Cloudflare's skill has two modes. Guidance mode, a focused review using only the parts that apply, fits a one-shot Check run. Full audit mode starts hunter and verifier sub-agents, writes to a directory outside the worktree and runs its own validators in an OS sandbox; that waits for its own run role. Its Markdown is about 183 KB, so a stage should ship `SKILL.md` and only the companion guides it names.

## Next: shipping the packs

Pinning either source as a shipped pack goes through `scripts/generate-workflow-packs.mjs`, whose pack list is fixed, and adding either as a selectable workflow changes the workflow list in `spec/`. Both are trust surfaces and need the owner's signature. Until then, both can be added in the editor with Import URL, and this check applies to them.
