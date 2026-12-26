# Basis: Refresh the workflow packs and add an on-demand refresh command

**Change slug:** `workflow-pack-refresh`
**Owner:** Ben Huffer
**Date:** 2026-12-26
**Status:** Built, for owner review.

## Mission / need

The packs are pinned, so they do not follow their authors on their own. The sync script needed a hand-made checkout per pack, and since the add-on packs landed it exited with an error on every run (`agent-skills: no workflow.json`).

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Update the packs from time to time | "we should probably update on occasion to match theirs" | 2026-12-26, the owner's project chat | Bring the packs to the authors' current versions and make it easy to repeat on request. | A schedule or timer |
| D2 | Hold Cloudflare's pack at its pin | none: authoring agent's choice, open to the owner | 2026-12-26, the same chat | Its newer versions work through helper scripts Control Rod does not ship. | Shipping those scripts |

## Proposal

1. `scripts/sync-workflow-packs.mjs --latest` (`pnpm update:workflow-packs`): fetch each author's newest commit, regenerate, update the notices and budgets, print the report. `--dry-run` writes nothing.
2. Fix the sync so add-on packs do not fail it.
3. `hold` in `pins.json` keeps a pack at its pin, with the reason.
4. Move Superpowers, Pocock and Agent Skills; one sentence in the Superpowers intake card.

## Out of scope

Scheduled updates, a button in the app, and the helper scripts of any upstream.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Superpowers, Pocock and Agent Skills sit at their authors' newest commits and pass `--check`; every stage skill resolves; one command refreshes the packs on request, with a dry run; the pack, API and web tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
