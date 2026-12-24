---
title: Install on a Mac
description: Download Control Rod, open it the first time, and sign in your agents.
---

Control Rod runs on Mac, [Ubuntu](../install-ubuntu/) and [Windows](../install-windows/). This page is for Mac.

## 1. Install

Open **Terminal** and paste this line:

```sh
curl -fsSL https://flyfission.github.io/Control-Rod/install.sh | sh
```

It picks the build for your Mac (Apple silicon or Intel), checks the download against the release's checksums, puts **Control Rod** in Applications, and adds the `controlrod` command. Open a new Terminal window afterwards so it finds the command. Run the same line again any time to update.

### Or download the file yourself

Get the `.dmg` from the [download page](../../download/): **Apple silicon** (M1 and newer) or **Intel**. Open it and drag Control Rod into Applications. A file downloaded in a browser asks once before the first open:

1. Open Control Rod. macOS says it can't check it. Press **Done**.
2. Open **System Settings**, then **Privacy & Security**.
3. Scroll down and press **Open Anyway** next to Control Rod.

To add the `controlrod` command to a copy installed this way, run the line above; it replaces the app with the same version and adds the command.

## 2. Open it

Open **Control Rod** from Applications, or type `controlrod start` in Terminal.

## 3. Sign in your agents

Control Rod uses the coding agents already signed in on your Mac. It runs them with the sign-ins they already have.

You need at least one, and two from different companies so one can check the other:

| Agent | How to get it |
| --- | --- |
| Claude Code | [claude.com/claude-code](https://claude.com/claude-code), then run `claude` once to sign in |
| Codex | [OpenAI's Codex CLI](https://github.com/openai/codex), then run `codex` once to sign in |
| Antigravity, Grok, OpenCode | Optional. Install and sign in, and Control Rod finds them. |

**Setup** in the app shows which agents it found and whether each is signed in.

## 4. Type your name and start

The first screen is **Set up Control Rod**. Type your name and press **Start**. That's all it takes. Passkeys are optional. Your workspace data stays in `~/.controlrod` on your Mac.

### Add a passkey when you want one

A passkey (Touch ID or a security key) adds proof that it was you who said yes. Add one with `controlrod passkey add`. A few steps, such as sealing the record, refuse until you have one, and they say so.

Passkeys work in your browser, not inside the app window. When a step needs yours, choose **Control Rod → Open in Browser** (`Cmd+Shift+O`) and do it there. It's the same Control Rod, just in Safari or Chrome.

Next: [run your first card](../first-card/).
