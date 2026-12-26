---
title: Install on Windows
description: Run Control Rod on Windows 11 through Ubuntu on WSL, in three steps.
---

On Windows, Control Rod runs inside Ubuntu on WSL, the Linux that Windows 11 includes. Your coding agents run there too, each in its own sandbox. The app opens in a normal Windows window from the Start menu.

## 1. Turn on Ubuntu

Open **PowerShell** and run:

```powershell
wsl --install -d Ubuntu-24.04
```

Restart when Windows asks, then open **Ubuntu 24.04** from the Start menu and choose a user name and password. Check that it runs as WSL 2:

```powershell
wsl -l -v
```

The **VERSION** column should say **2**.

## 2. Install Control Rod inside Ubuntu

In the Ubuntu window, paste this line:

```sh
curl -fsSL https://flyfission.github.io/Control-Rod/install.sh | sh
```

It installs the Ubuntu package with apt (type the Ubuntu password you just chose when it asks), adds the `controlrod` command, and adds `wslu`, which lets Control Rod open links in your Windows browser. Run the same line again any time to update.

## 3. Sign in your agents inside Ubuntu, then open Control Rod

Install and sign in your coding agents in the same Ubuntu window, as on [Ubuntu](../install-ubuntu/#2-sign-in-your-agents). Keep your code in Ubuntu's own folders (for example `~/code`), where agents run fastest.

Open **Control Rod (Ubuntu-24.04)** from the Windows Start menu. You can also type `controlrod start` in the Ubuntu window.

:::note[The Windows installer]
The optional Windows workspace installer (`.exe`) is on the [GitHub releases page](https://github.com/FlyFission/Control-Rod/releases/latest). It is for browsing and planning. A pre-alpha installer may be unsigned, so Windows may warn before opening it. Agent runs happen in Ubuntu; follow this guide to get the whole app.
:::

Next: [run your first card](../first-card/).
