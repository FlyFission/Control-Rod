---
name: doctor
description: Report whether this machine can run a Control Rod blind check, without changing anything. Use when a check was refused, a checker CLI seems missing or signed out, or the user asks whether Control Rod is ready here.
---

# Can this machine run a check?

This skill only looks. It installs nothing, signs in to nothing and fixes nothing. Run each command, read what it prints, and report.

## 1. The Control Rod command

```bash
controlrod version
```

If the command is not found, record that and skip to the report. Do not build or install it. The report should point the user to `docs/quickstart-check.md` in https://github.com/FlyFission/Control-Rod, which gives the one build command.

## 2. The agent CLIs and their sandboxes

```bash
controlrod runtimes
```

This runs Control Rod's own probe of every agent CLI it finds. It changes nothing and always exits 0, so read the lines:

- `ok` at the start of a line: that CLI can run. Indented lines under it are notes; pass them on.
- `--` at the start of a line: that CLI cannot run here, and the rest of the line says why (for example a missing sandbox tool, macOS only, or not supported yet). Keep the reason as printed.

A check needs a ready CLI from a vendor other than the author's. In Claude Code the author is `claude`, so another vendor's CLI (for example Codex) must show `ok`. In Codex the author is `codex`, so Claude Code or another vendor's CLI must show `ok`.

Lines named "Practice agent" and "Practice checker" are built-in stand-ins for trying the app. They are not a real second vendor; do not count them.

## 3. The repository

```bash
git rev-parse --show-toplevel
git status --short
```

A check compares two commits, so it needs a git repository, and it does not see uncommitted changes. Record whether this folder is a repository and whether it has uncommitted work.

## Report

Give one short table:

| Check | Status | What was seen, or what to do next |
| --- | --- | --- |
| Control Rod command | Ready or blocked | Version, or that it was not found |
| A checker from another vendor | Ready or blocked | Which CLI is ready, or each reason as printed |
| Repository | Ready, warning or blocked | Repository found; uncommitted work, if any |

Say "ready to check" only when every row is ready or a warning. If a row is blocked, or a command could not be run, name that row and leave the overall answer open.

## Boundaries

This skill never:

- runs `controlrod doctor --fix`, `controlrod agents update`, or any install, update or sign-in command
- asks for a token, key or sign-in code in the chat
- runs a check (that is the `check` skill, which asks first)
- edits any file

When something is blocked, give the user the command that would fix it and let them run it.
