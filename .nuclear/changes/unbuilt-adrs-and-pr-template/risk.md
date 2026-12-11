# Risk: four unbuilt decisions, pull request template

**Purpose:** Name what this change could get wrong and the least evidence needed before it merges.

**Change slug:** `unbuilt-adrs-and-pr-template`
**Owner:** Ben Huffer
**Date:** 2026-12-08
**Lifecycle phase:** Verify
**Status:** Awaiting the owner's recorded yes.

---

## Mission anchor

- **Objective:** make two files stop misleading agents: the pull request template (it still offers "administrative" as a way to skip a record) and four ADRs marked Accepted whose technology is not in the code.
- **Success criterion (done when):** the template matches AGENTS.md rule 1; ADRs 0007, 0009, 0013 and 0014 each say plainly they are not built; no Decision text changes.
- **Trust surface:** `.github/` and `docs/adr/` are CODEOWNERS paths. Both need the owner's recorded yes (`ship.md`, Signature).
- **Non-goals:** changing any decision, any other ADR (0017 states a constraint, so it is left alone), any code.

## Risk class

Low. Documentation. No runtime behaviour changes.

## Selected mode

- **Mode:** Standard
- Basis: trust-surface paths under CODEOWNERS are touched.

## Questioning-attitude summary

| Question | Answer |
|---|---|
| What could this quietly get wrong? | Calling something unbuilt that is built. The grep over code and package files found no hit for any named technology (`evidence/grep-unbuilt.txt`). A different spelling or a plain-text dependency elsewhere would be missed. |
| Does it decide something the owner has not? | No. Status stays Accepted. The added sentence says only what the code does today. |
| Could the template change let an author skip a needed record? | The template now points at AGENTS.md rule 1, which names what needs a record. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- Each claim in `trace.md` has a status.

## Source-lineage note

Structure follows nuclear-grade context engineering; public source map at https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. No compliance claim is made.
