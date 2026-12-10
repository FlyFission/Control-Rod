---
title: SCRAM and stopping work
description: Stop running agents with one press.
---

**SCRAM** is the stop button. In a reactor, a SCRAM drops the control rods and shuts it down. In Control Rod, it stops the running agents in the scope you pick: everything, one project, or one package. You give a reason, and each run in scope moves to **Stopping** and ends at its next check-in with the daemon, usually within seconds.

## What it does

- Stops every run in scope.
- Takes back any access agents were given for preparing work.
- Holds anything that was mid-flight in quarantine, so you can look at it before it goes anywhere.

The Plant view turns red and the board locks, so it's obvious work is stopped.

## Starting again

Restarting is a separate, signed step, so nothing restarts by accident. You review the stopped runs first, then restart the scope.
