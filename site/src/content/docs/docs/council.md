---
title: The council of agents
description: Who builds, who checks, and what happens when an agent is missing.
---

Control Rod seats several coding agents at one table and gives each a job.

## Two seats on every card

- **Author** builds the change, in its own copy of your repo.
- **Checker** reviews it. By default the checker comes from a **different company** than the author, so a model never grades its own work. You can override that in writing if you only have one company's agents.

The checker gets the task, its criteria, the change and the test results, and from the second round the last check's findings. The author's notes and transcript stay out, so it judges the work on its own merits.

## Who can sit where

| Agent | Today |
| --- | --- |
| Claude Code | Builds and checks |
| Codex | Builds and checks |
| Antigravity | Checks. Builds outside a repo checkout. macOS only |
| Grok | Checks. Builds anywhere, in a repo checkout when you pick it. macOS and Linux |
| OpenCode | Builds on open models, in a repo checkout when you pick it. Linux; macOS is being fixed |
| Your own local or hosted model | Planned |

## Picking agents

Each board column has an agent picker at the top. Cards follow it. To use a different agent for one card, open the card's advanced settings.

## When an agent is missing

If the author agent is signed out or missing, the next eligible agent in your lineup takes the seat. The card says so plainly, and by default it stops before merge so you can look.

A checker stays fixed with one exception: if its usage limit runs out before it gives a verdict, the check goes to another ready agent that is not the author's, and the card says so. A check that already failed stays failed until you sign an override. A missing checker waits for you.

If you only have one company's agent, you can still run cards by signing a written override that says so.
