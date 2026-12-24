# Basis: Control Rod on Ubuntu

**Change slug:** `ubuntu-sandbox`
**Owner:** Ben Huffer
**Date:** 2026-12-11
**Status:** Planning. Plan under blind review; no runtime change yet.

## Mission / need

The Linux installers exist but nobody can download them from the website, no installed build has been proven, and agent sandboxes on stock Ubuntu 24.04 and 26.04 behave differently from WSL2, where they were proven. A probe on stock runners showed that on 26.04 a sandbox inside a sandbox (an agent's own sandbox inside the checker mount) is refused.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
| --- | --- | --- | --- | --- | --- |
| D1 | Ship the full app on Ubuntu, prove it, fix what breaks, offer all three platforms on the website. | "Let's do it." | 2026-12-11, project thread at 01:47 UTC | Plan, review, then build; trust-surface edits wait for his recorded yes. | Native Windows sandbox; other distros. |
| D2 | Spec first, reviewed by Codex and an independent Claude before implementation. | "Make sure you make a really good spec/plan then run it by codex and independent claude for review before implementation." | 2026-12-11, project chat at 01:48 UTC | Two blind review rounds on the plan before code. | — |
| D3 | Build the 26.04 checker fix and edit the protected files as planned. | "Yes, build it as planned" | 2026-12-11, decision card in the project thread at 02:26 UTC | Covers editing; merge waits for his yes on the reviewed PR. | Machine-wide AppArmor changes by the package. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On stock Ubuntu 24.04 and 26.04 with the user-namespace restriction on, the installed .deb runs a sandboxed author and checker with no manual system step, proven by a CI job that gates the release attach; the website offers the Ubuntu and Windows downloads.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
