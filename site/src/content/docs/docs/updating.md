---
title: Updating
description: How to get the newest Control Rod.
---

## The app (Mac, Ubuntu, Windows through WSL)

```sh
controlrod update
```

It stops Control Rod (running work finishes first), installs the newest release for your machine, and starts it again if it was running. It is the same as running the install line again:

```sh
curl -fsSL https://flyfission.github.io/Control-Rod/install.sh | sh
```

`controlrod update --check` only says which version you have and which is newest. Your projects and history live in `~/.controlrod` and are kept.

The app also checks for a newer release once each time it opens, and **Check for Updates…** checks on demand. `CONTROLROD_UPDATE_CHECK=0` turns that check off.

## Running from source

If you run Control Rod from a clone of the repository:

```sh
controlrod update
```

It waits for running work to finish, moves to the newest version, rebuilds and starts again. If the build fails, it goes back to the version you had. `controlrod update --check` only lists what's new.
