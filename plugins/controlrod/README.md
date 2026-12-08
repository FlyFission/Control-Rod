# Control Rod plugin for coding agents

Ask for a blind check from inside the agent session where the work was just written. The plugin adds two skills to Claude Code and Codex. Both are instructions for running the `controlrod` command you already built; the plugin itself ships no program and downloads nothing. Running a check does send the diff and your criteria to the checker vendor's CLI (the one from a different vendor than your agent), and the skill tells you which one before it runs.

| Skill | Does |
| --- | --- |
| `check` | Sets up `controlrod check` on the current branch: works out the author and the range, settles the acceptance criteria with you, shows the plan, runs once after your yes, and reports the verdict and findings unchanged |
| `doctor` | Reports whether this machine can run a check (the command, a ready CLI from another vendor, the repository). Changes nothing |

## Before you install

Build the standalone command once, and sign in to a CLI from a vendor other than the one you write with. [docs/quickstart-check.md](../../docs/quickstart-check.md) has both steps.

## Install

**Claude Code**

```sh
claude plugin marketplace add FlyFission/Control-Rod
claude plugin install controlrod@control-rod
```

Start a new session, then run `/controlrod:doctor` or `/controlrod:check`, or just ask for "a Control Rod check on this branch".

**Codex** (untested: Codex CLI 0.172.0 accepts `codex plugin marketplace add <owner/repo>` and has `codex plugin add <plugin>@<marketplace>`, but this repository has not been added or installed from in Codex, and the manifest's `capabilities` list is unconfirmed)

```sh
codex plugin marketplace add FlyFission/Control-Rod
```

Open `/plugins` in Codex and install Control Rod (or run `codex plugin add controlrod@control-rod`). In a fresh task, ask: "Check this branch with Control Rod."

## What to expect

- The author is the agent you are talking to, and the checker is a different vendor's CLI on your machine. In Claude Code that usually means Codex checks; in Codex, Claude Code checks. `controlrod check` refuses a checker from the author's own vendor.
- The check uses your subscription for the checker's vendor and can take up to 15 minutes.
- The skill asks before it runs, and it will not rerun with a different checker or softer criteria after a fail.
- The result is one standalone check. The author runtime is declared by the caller and not verified, and nobody has signed anything. For passkey sign-off and a receipt others can check offline, use the full workspace.

## A note on who holds the rules

Inside the full Control Rod workspace, the kernel and your passkey hold the gates. Here, the rules in the two skill files are instructions to your agent, and an agent can ignore instructions. What still holds without them is what `controlrod check` enforces itself: the checker's vendor differs from the author's, the checker sees only the diff and the criteria, and `--criteria-ref` reads the criteria from the base branch so the branch cannot edit its own checklist. Keep your criteria in a file on the base branch if you want that last protection.

## Status

Preview. The Claude Code manifests pass `claude plugin validate --strict`, and the plugin installs and lists both skills from a local checkout. Not yet verified: installing from GitHub, the Codex install, and a check started from a skill with live sign-ins. `tools/test_agent_plugin.py` keeps the manifests in step and fails if a skill names a `controlrod check` flag that does not exist.

Cursor and pi are not packaged yet. The packaging idea comes from [docs/patterns/portal-ai-plugins.md](../../docs/patterns/portal-ai-plugins.md).
