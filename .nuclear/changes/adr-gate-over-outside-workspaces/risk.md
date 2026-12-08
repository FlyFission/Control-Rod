# Risk: ADR 0026, gate and record layer over outside workspaces

**Purpose:** Name what this change could get wrong and the least evidence needed before it merges.

**Change slug:** `adr-gate-over-outside-workspaces`
**Owner:** Ben Huffer
**Date:** 2026-12-07
**Lifecycle phase:** Verify
**Status:** Ready for owner review.

---

## Mission anchor

- **Objective:** record a proposed architecture decision: Control Rod is the gate and record layer over outside agent workspaces (option A), with C kept as a later option.
- **Success criterion (done when):** the ADR is Proposed, states what exists at HEAD with citations, edits no existing ADR, and the public-claims and register checks add no problem.
- **Trust surface:** `docs/adr/` is a CODEOWNERS path. The ADR stays Proposed until the owner's recorded yes is in the `Signature` table in `ship.md` (`0025-sole-maintainer-sign-off`).
- **Non-goals:** any code, kernel, policy or spec change; building #129 to #133; deciding option C; editing ADR 0019 or 0024.

## Risk class

Low. Documentation. No runtime behaviour changes.

## Selected mode

- **Mode:** Standard
- Basis: the change adds an ADR, which moves it up from Quick (as for `council-first-direction`).

## Questioning-attitude summary

| Question | Answer |
|---|---|
| What could this quietly get wrong? | Saying more is built than is. The ADR and the two paragraphs say plainly that outside work cannot yet be brought in for a signature (#132) and cite the code and docs for what exists. |
| Does it decide something the owner has not? | No. Status is Proposed, `docs/boundary.md` says "proposed", `README.md` is unchanged, and the ADR does not decide C. |
| Does it conflict with ADR 0024? | It does not contradict decisions 1 to 7, but it moves the emphasis: ADR 0024 decision 1 calls the table the product, and option A makes the gate and record the identity. The ADR states this, and the live-terminal spike, for the owner. |
| Could a number be typed by a model? | The ADR cites no figure. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- Each claim in `trace.md` has a status.

## Source-lineage note

Structure follows nuclear-grade context engineering; public source map at https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. No compliance claim is made.
