---
title: Install on a Mac
description: Download Control Rod, open it the first time, and sign in your agents.
---

Control Rod runs on macOS today. Windows and Linux are planned.

## 1. Download

Get the `.dmg` from the [latest release](https://github.com/FlyFission/Control-Rod/releases/latest).

- **Apple silicon** (M1 and newer): the file ending in `arm64.dmg`.
- **Intel Mac**: the file ending in `x64.dmg`.

Open the `.dmg` and drag Control Rod into Applications.

## 2. Open it the first time

Release builds are not notarized by Apple yet, so macOS asks once:

1. Open Control Rod. macOS says it can't check it. Press **Done**.
2. Open **System Settings**, then **Privacy & Security**.
3. Scroll down and press **Open Anyway** next to Control Rod.

After that it opens like any other app.

:::tip[Want to check the file first?]
Each release has a `SHA256SUMS` file. In Terminal, run `shasum -a 256 ~/Downloads/Control-Rod-*.dmg` and compare.
:::

## 3. Sign in your agents

Control Rod uses the coding agents already signed in on your Mac. It never asks for API keys and never reads your login tokens.

You need at least one, and two from different companies so one can check the other:

| Agent | How to get it |
| --- | --- |
| Claude Code | [claude.com/claude-code](https://claude.com/claude-code), then run `claude` once to sign in |
| Codex | [OpenAI's Codex CLI](https://github.com/openai/codex), then run `codex` once to sign in |
| Antigravity, Grok, OpenCode | Optional. Install and sign in, and Control Rod finds them. |

**Setup** in the app shows which agents it found and whether each is signed in.

## 4. Type your name and start

The first screen is **Set up Control Rod**. Type your name and press **Start**. There's no password, and passkeys are off by default. Your workspace data stays in `~/.controlrod` on your Mac.

### Add a passkey when you want one

A passkey (Touch ID or a security key) adds proof that it was you who said yes. Add one with `controlrod passkey add`. A few steps, such as sealing the record, refuse until you have one, and they say so.

Passkeys work in your browser, not inside the app window. When a step needs yours, choose **Control Rod → Open in Browser** (`Cmd+Shift+O`) and do it there. It's the same Control Rod, just in Safari or Chrome.

Next: [run your first card](../first-card/).
