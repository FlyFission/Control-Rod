# Control Rod plugin for coding agents

Ask for a blind check from inside the agent session where the work was just written. This package supports **Claude Code**, **Codex**, and **Cursor**. All definitions are instructions for running the `controlrod` command you already built; the package ships no binary and downloads nothing. Running a check sends the diff and your acceptance criteria to the checker vendor's CLI (a different vendor than your authoring agent), and the instructions tell you which one before running.

| Component | Host | Does |
| --- | --- | --- |
| `skills/check/SKILL.md` | Claude Code, Codex | Sets up `controlrod check` on the current branch: works out the author and range, settles acceptance criteria with you, shows the plan, runs once after your yes, and reports the verdict and findings unchanged |
| `skills/doctor/SKILL.md` | Claude Code, Codex | Reports whether this machine can run a check (the command, a ready CLI from another vendor, the repository). Changes nothing |
| `.cursor/rules/controlrod-check.mdc` | Cursor | Mirrors the same read-only readiness check and blind cross-vendor `controlrod check` workflow as an agent-requested Cursor rule (`alwaysApply: false`) |

## Before you install (prerequisites)

1. Build the standalone `controlrod` binary once and sign in to a CLI from a vendor other than the one you write with. See [docs/quickstart-check.md](../../docs/quickstart-check.md) for both steps.
2. Verify your machine is ready before installing:

```sh
controlrod version
controlrod runtimes
```

Confirm `controlrod version` prints a version and `controlrod runtimes` shows `ok` for at least one real CLI from a different vendor family than your authoring agent (ignore built-in "Practice agent" / "Practice checker" stand-ins).

## Install and verify

### Claude Code

From GitHub:

```sh
claude plugin marketplace add FlyFission/Control-Rod
claude plugin install controlrod@control-rod
```

From a local checkout:

```sh
claude plugin marketplace add /path/to/Control-Rod
claude plugin install controlrod@control-rod
```

**Verify:** Start a new Claude Code session and run `/controlrod:doctor` (read-only) or `/controlrod:check`, or ask "Can this machine run a Control Rod check?".

### Codex

*(Preview / unverified in live Codex CLI: Codex CLI 0.172.0 accepts `codex plugin marketplace add <owner/repo>` and `codex plugin add <plugin>@<marketplace>`, but live installation from GitHub and the manifest's `capabilities` list have not yet been verified end-to-end.)*

From GitHub:

```sh
codex plugin marketplace add FlyFission/Control-Rod
```

From a local checkout:

```sh
codex plugin marketplace add /path/to/Control-Rod
```

Open `/plugins` in Codex and install **Control Rod** (or run `codex plugin add controlrod@control-rod`).

**Verify:** In a fresh Codex task, ask "Can this machine run a Control Rod check?" or "Check this branch with Control Rod."

### Cursor

Cursor loads project rules from `.cursor/rules/*.mdc`. Copy the rule from a local checkout of Control Rod into your target repository:

```sh
mkdir -p /path/to/your-repo/.cursor/rules
cp /path/to/Control-Rod/plugins/controlrod/.cursor/rules/controlrod-check.mdc \
  /path/to/your-repo/.cursor/rules/controlrod-check.mdc
```

**Verify:**
1. Open Cursor in `/path/to/your-repo` and check **Cursor Settings → Rules** to confirm `controlrod-check.mdc` appears as an agent-requested rule (`alwaysApply: false`).
2. In Agent chat, ask "Can this machine run a Control Rod check?" — Cursor should run only read-only checks (`controlrod version`, `controlrod runtimes`, `git rev-parse --show-toplevel`, `git status --short`) and report readiness.
3. Ask "Check this branch with Control Rod" — Cursor should confirm your authoring vendor (`--author-runtime`), range, and criteria, show the full plan, and wait for your explicit yes before running `controlrod check`.

## What to expect

- The author is the agent/vendor that wrote the diff, and the checker is a different vendor's CLI on your machine. In Claude Code that usually means Codex checks; in Codex, Claude Code checks; in Cursor, declare whichever underlying vendor wrote the diff. `controlrod check` refuses a checker from the author's own vendor.
- The check uses your subscription for the checker's vendor and can take up to 15 minutes.
- The instructions ask before running, and will not rerun with a different checker or softer criteria after a fail.
- The result is one standalone check. The author runtime is declared by the caller and not verified, and nobody has signed anything. For passkey sign-off and a receipt others can check offline, use the full workspace.

## A note on who holds the rules

Inside the full Control Rod workspace, the kernel and your passkey hold the gates. Here, the rules in the skill files and Cursor `.mdc` rule are instructions to your agent, and an agent can ignore instructions. What still holds without them is what `controlrod check` enforces itself: the checker's vendor differs from the author's, the checker sees only the diff and the criteria, and `--criteria-ref` reads the criteria from the base branch so the branch cannot edit its own checklist. Keep your criteria in a file on the base branch if you want that last protection.

## Status

Preview. The Claude Code manifests pass `claude plugin validate --strict`, and the plugin installs and lists both skills from a local checkout. Not yet verified end-to-end: installing from GitHub, the Codex install, Cursor live session execution, and a check started from a skill with live sign-ins.

Run `python3 -m unittest tools/test_agent_plugin.py -v` to verify that the Claude Code, Codex, and Cursor definitions stay in sync with `daemon/cmd/controlrod/main.go` and `daemon/internal/runner/check.go`.

`pi` is not packaged yet. The packaging idea comes from [docs/patterns/portal-ai-plugins.md](../../docs/patterns/portal-ai-plugins.md).

