---
title: Check-in points
description: Choose where Control Rod stops and asks you.
---

You decide where you step in. Each project has a setting for what needs your sign-off.

| Setting | What happens |
| --- | --- |
| **Light** | Cards start on their own. A pass from the checker is accepted on its own and opens a draft pull request. |
| **Balanced** | Cards start on their own once the plan is drafted. You sign each accept. This is the default for new projects. |
| **Everything** | You sign every step. |

Set a default for all projects in **Setup**, under **What needs your passkey**. A project can override it.

## Always asks

Some work always stops for you, whatever the setting:

- Safety work and restricted data
- Projects set to Nuclear context
- Restarting after a SCRAM

## How you sign

By default you sign with a press while you're signed in. Control Rod checks it's you and what version you saw. Agents running on your Mac hold no session, so they can't press the button for you.

For stronger proof, add a passkey (Touch ID or a security key) with `controlrod passkey add`. Set `CONTROLROD_PASSKEYS=on` to ask for one at every step.
