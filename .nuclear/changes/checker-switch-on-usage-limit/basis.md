# Basis: A check whose chosen checker is used up goes to another vendor's agent

Dec 9 2026, the owner's Mac: a card was planned, released and authored by Claude in 81 s with no press, then its Codex pre-check waited about 24 hours because Codex's usage limit was used up, while Antigravity and Grok were ready. Asked on a decision card ("When the checker's usage runs out, may another vendor check instead?"), the owner chose "Yes, switch to a free checker" (2026-12-10 02:52 UTC). This amends ADR 0024 decision 6 ("check and refute roles never fail over") for this one cause.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When the chosen checker's whole-subscription usage limit is used up, a queued pre-check goes to a ready agent that is not used up and is not the author's runtime, recorded as a run.checker-switched event (from, to, reason, until) and shown on the card through PackageView.checker_switch. With no such agent it waits for the reset as before. A check that already failed still needs its signed override. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
