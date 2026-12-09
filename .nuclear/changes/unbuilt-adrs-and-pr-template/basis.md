# Basis: four unbuilt decisions, pull request template

**Related risk record:** `risk.md`
**Change slug:** `unbuilt-adrs-and-pr-template`
**Owner:** Ben Huffer
**Date:** 2026-12-08
**Decision this basis supports:** whether the owner approves this pull request for the trust surfaces `.github/` and `docs/adr/`.

---

## Mission / need

An audit found the template contradicts AGENTS.md rule 1, and four Accepted ADRs describe technology the repository does not use. Agents read an Accepted ADR as a description of today's system.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Mark ADRs 0007, 0009, 0013 and 0014 as not built, and reword the template line. | none: authoring agent's choice, open to the owner | 2026-12-08, authoring session | The wording and the choice of these four ADRs are the agent's. | Changing any Decision text, any other ADR, or the owner's yes. |

## Fixed inputs

- `AGENTS.md` rule 1; `docs/collaboration.md`.
- `origin/main` at `7d88afd8`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- A reviewer can see what is changed and that no yes is claimed.

## Source-lineage note

Structure follows nuclear-grade context engineering; public source map at https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. No compliance claim is made.
