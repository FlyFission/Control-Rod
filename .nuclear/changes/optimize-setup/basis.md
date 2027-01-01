# Optimize my setup

**Date:** 2027-01-01

The owner should be able to discover an existing model service, verify it, save a preference and use it without opening a shell. Build on #659. The signed-in installation owner chooses where a question goes. Being listed on Tailscale does not grant permission. No automatic pairing, model license acceptance, code execution, cloud fallback or changes to approval policy.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Terminal-free setup | "I want someone to install Control Rod, click Optimize my setup and never have to open a terminal." | 2027-01-01, owner chat | Put setup and testing in the app. | No unattended downloads or network changes. |
| D2 | Limit discovery and keep private device choice explicit | none: authoring agent's choice, open to the owner | 2027-01-01, implementation review | Ask the owner to choose each private destination. | No automatic pooling. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An owner can complete setup without a terminal. A different user, an unselected or changed peer, or a failed check cannot silently redirect the question. Confirm the protected diff before release.

## Source-lineage note

Control Rod #659 and the repository collaboration rules. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
