---
title: Install on Ubuntu
description: Install Control Rod on Ubuntu 24.04 or 26.04 and sign in your agents.
---

Control Rod runs on Ubuntu 24.04 and 26.04 LTS, on x64 and Arm.

## 1. Install

In a terminal, paste this line:

```sh
curl -fsSL https://flyfission.github.io/Control-Rod/install.sh | sh
```

It picks the package for your machine (x64 or Arm), checks it against the release's checksums, and installs it with apt, which asks for your password once. No `curl`? Run `sudo apt install curl` first. Run the same line again any time to update.

The package brings what agent runs need: **bubblewrap**, which gives each agent run its own sandbox, and **socat**, which Claude Code's sandbox uses. It also installs the app's own AppArmor profile, the standard one for desktop apps built this way, which lets Control Rod start those sandboxes.

### Or download the file yourself

Get the `.deb` from the [download page](../../download/) and install it with `sudo apt install ~/Downloads/Control-Rod-*.deb`. Use `apt`, as shown: it also installs bubblewrap and socat, and it adds the `controlrod` command.

Open **Control Rod** from your app menu, or type `controlrod start`.

## 2. Sign in your agents

Control Rod uses the coding agents already signed in on your computer. Install at least one, and two from different companies so one can check the other:

| Agent | How to get it |
| --- | --- |
| Claude Code | [claude.com/claude-code](https://claude.com/claude-code), then run `claude` once to sign in |
| Codex | [OpenAI's Codex CLI](https://github.com/openai/codex), then run `codex` once to sign in |
| Grok, OpenCode | Optional. Install and sign in, and Control Rod finds them. |

**Setup** in the app shows which agents it found, whether each is signed in, and whether agent sandboxes work on this computer.

## 3. Type your name and start

The first screen is **Set up Control Rod**. Type your name and press **Start**. Your workspace data stays in `~/.controlrod`.

The package also adds the `controlrod` command for the terminal. It uses the same app and the same workspace: `controlrod "fix the login typo"` inside a repository adds a card, `controlrod cards` lists them, and `controlrod doctor` checks the computer.

## Remove it

```sh
sudo apt remove control-rod
```

Your workspace in `~/.controlrod` stays until you delete it.

## Other Linux

An AppImage is on the [download page](../../download/) for other distributions. It is early: it needs FUSE (`libfuse2` or `libfuse2t64`), and agent sandboxes need bubblewrap set up by hand on systems that limit user namespaces. The `.deb` is the smoothest way on Ubuntu.

Next: [run your first card](../first-card/).
