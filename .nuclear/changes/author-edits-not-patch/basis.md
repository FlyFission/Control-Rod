# Basis: Take an author's changes from its checkout, not from a hand-written patch

Issue #377. The checkout prompt asked every author to write all its repository changes into out/changes.patch by hand (daemon/internal/runner/checkout.go). Agents edit files naturally and get the patch wrong: cards B44DFF3A and 723F7A44 wrote several patches (change record one-change-patch), and a run that edits but forgets the patch delivers nothing. A plain terminal never asks this. A review of the daily-driver plan (Antigravity, Gemini 4 Neon) named it as one of the two reasons cards feel slower and less reliable than a terminal.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author in a checkout only edits files. After a successful run whose checkout identity is confirmed, the daemon reads the changes with git through a throwaway index and delivers them as changes.patch, replacing any patch the agent wrote and noting a mismatch. Ignored files and .controlrod-run-* are left out; the real index, HEAD and branch are untouched. The author prompt no longer asks for a patch. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
