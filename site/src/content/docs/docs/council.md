---
title: The council of agents
description: Who builds, who checks, and what happens when an agent is missing.
---

Control Rod seats several coding agents at one table and gives each a job.

## Two seats on every card

- **Author** builds the change, in its own copy of your repo.
- **Checker** reviews it. By default the checker comes from a **different company** than the author, so a model never grades its own work. You can override that in writing if you only have one company's agents.

The checker sees the change and the test results. It does not see the author's reasoning or self-justification, so it can't be talked into agreeing.

## Who can sit where

| Agent | Today |
| --- | --- |
| Claude Code | Builds and checks |
| Codex | Builds and checks |
| Antigravity | Checks. Builds outside a repo checkout. macOS only |
| Grok | Checks. Builds outside a repo checkout. macOS and Linux |
| OpenCode | Builds outside a repo checkout on open models. macOS and Linux |
| Your own local or hosted model | Planned |

## Picking agents

Each board column has an agent picker at the top. Cards follow it. To use a different agent for one card, open the card's advanced settings.

## When an agent is missing

If the author agent is signed out or not installed, the next eligible agent in your lineup takes the seat. The card says so plainly, and by default it stops before merge so you can look.

Checkers never switch. A checker swap could be used to shop for a pass, so a missing checker waits for you instead.

If you only have one company's agent, you can still run cards by signing a written override that says so.
