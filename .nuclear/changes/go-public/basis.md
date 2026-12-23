# Basis: Get the repo and first run ready for new people

**Change slug:** `go-public`
**Owner:** Ben Huffer
**Date:** 2026-12-23
**Status:** Built, for owner review.

## Mission / need

The owner asked whether everything is ready to go public, with a deep review and polish first. Six reviews compared the public pages, a fresh install and the code. Three results touch how work is checked or a protected path, so they have this record:

1. The README and site say the checker works without the author's notes. The checker did get `SUMMARY.txt`, `CHOICES.json` and `RESPONSE.md` along with the work.
2. On a packaged install, `controlrod doctor` reported Node, pnpm, Go and Python as missing, though the app brings what it needs.
3. A checkout's Git link should have the same protection as the rest of the sandbox gives.

## Proposal

1. The checker's inputs leave out the three files an author writes about its own work. They still reach the person on the card. The later-round brief no longer points at `RESPONSE.md`. This replaces step 2 of [checker-sees-earlier-findings](../checker-sees-earlier-findings/basis.md).
2. `doctor` skips the build tools on a packaged install and prints one line for the built-in runtime. It accepts Grok on Linux. `controlrod help` no longer reports itself as an unknown command.
3. The checkout keeps its own Git link. The test sandbox and Grok's command sandbox keep a checkout's `.git` file read-only. After the base tests the daemon confirms the link before it restores files, and after a run it confirms the link before any git command. A submodule folder filled during a run stays out of the patch and the card's diff. The card's status reads do not open it.
4. The rest needs no record: corrected README, site and docs, removed leftovers, small app fixes, new pictures.

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Review and polish before going public. | "Do you want to do a full deep dive? And with a few subagents on polishing all this before we go public" | 2026-12-23, project chat | Reviews and draft fixes may start. | The merge, asked separately (see ship.md). |

## Out of scope

Who may check, the verdict rules, the number of rounds, and the checker's file format are unchanged.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The public pages match what the code does, `controlrod doctor` is right on a packaged install, and no checker input holds the author's notes about its own work.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
