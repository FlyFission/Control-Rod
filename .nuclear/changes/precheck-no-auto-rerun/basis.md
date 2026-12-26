# Basis: an inconclusive pre-check waits for the person

**Change slug:** `precheck-no-auto-rerun`
**Related risk record:** `risk.md`
**Owner:** Ben Huffer
**Date:** 2026-12-08
**Decision this basis supports:** whether an inconclusive pre-check may stop queuing another author round by itself, and whether the software author may run a wider set of harmless commands.

## Mission / need

On a fresh install the owner typed two report-style cards against a repository. Intake wrote criteria that need a repository checkout and passing repository commands. The author's sandbox cannot run several of them and the checker has no checkout. Every pre-check came back inconclusive, and each inconclusive queued the author again (three rounds), spending runs that could not change the outcome. The card then read "Being checked" with nothing running. On accept, Control Rod tried to open a pull request from an empty patch and stored a raw git error.

## What changes

- `finishPreCheck` (`services/api/src/work.ts`): only a fail queues another author round. An inconclusive check leaves the package in verification. The inbox gets a dispute item that says the checker could not confirm the work and what the person can do. Accept with findings, return and reject stay open, and a new check can be requested.
- The board card reads "Needs your decision" with the reason "The checker could not confirm this work" while the latest check is inconclusive and no run is queued or running.
- An empty or blank patch is dropped before patches are joined, so a report-only card records "no changes" in plain words.
- Intake guidance, the checker's role text and the software author's brief and tool list are rewritten so each is told what the others can do. The checker's brief names the commit the author read.
- A queued run that the claim scan skips now logs one line saying why.

Not changed: the kernel, the spec, any signed path, the signing of decisions, the three-round cap on a fail, who may accept.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | The way these cards went was wrong and the information shown was poor. | "I don't really like what I had to do here, and I think our info could have been presented much better" | 2026-12-08, chat session (relayed to the implementing agent by the coordinating agent) | The owner wants the card to say plainly when it waits on them, and wants work that cannot change the outcome not to run. | It is not an instruction to widen what agents may run, and not approval to merge this change. |
| D2 | Widen the software author's command allowlist with file and formatting commands. | none: authoring agent's choice, open to the owner | 2026-12-08, chat session (the coordinating agent asked for it; the owner has not seen the list) | The agent chose the list. Each entry is in `ship.md` so the owner can strike any of them. | Shells, env, network tools and anything that opens apps are not on it. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 to FR-07 are met: an inconclusive check queues no author run and the card says it waits on the person; a fail still goes back to the author; an empty patch is nothing to publish; intake, the checker and the author are told what each can do; a run that is not handed out says why in the log.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
