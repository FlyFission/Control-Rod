---
title: Updating
description: How to get the newest Control Rod.
---

## The Mac app

Download the newest `.dmg` from the [releases page](https://github.com/FlyFission/Control-Rod/releases/latest) and drag it into Applications, replacing the old one. Your projects and history live in `~/.controlrod` and are kept.

Automatic updates are planned.

## Running from source

If you run Control Rod from a clone of the repository:

```sh
controlrod update
```

It waits for running work to finish, moves to the newest version, rebuilds and starts again. If the build fails, it goes back to the version you had. `controlrod update --check` only lists what's new.
