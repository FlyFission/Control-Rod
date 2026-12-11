---
title: Updating
description: How to get the newest Control Rod.
---

## The desktop app

Download the newest installer from the [download page](../../download/) and install it over the old one. Your projects and history live in `~/.controlrod` and are kept.

On Ubuntu, `controlrod update` prints the one command that downloads and installs the newest `.deb` (the same as in [Install on Ubuntu](../install-ubuntu/)).

The app checks for a newer release once each time it opens, and **Check for Updates…** checks on demand. When one is out, a quiet notice offers the installer for your machine. Installing it is still your step. `CONTROLROD_UPDATE_CHECK=0` turns the check off.

## Running from source

If you run Control Rod from a clone of the repository:

```sh
controlrod update
```

It waits for running work to finish, moves to the newest version, rebuilds and starts again. If the build fails, it goes back to the version you had. `controlrod update --check` only lists what's new.
