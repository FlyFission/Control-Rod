# Basis: The terminal control room reads true and opens a coding session

Dec 12 2026, the owner ran bare `controlrod` on a Mac after #477 and #479: "I started on my mac and instantly was overwhelmed", "s closed out, this is bad", "We were trying to build a control room like experience". Root causes, reproduced on the Mac and confirmed by an independent Codex read: (1) the CLI token opens only CLI_ROUTES, so every control-room reading returned 401 and the view fell back to the raw card list (finished cards, ids, AGE 0s, AUDIT PENDING); (2) `s` left the screen for a plain shell that looked like an exit, and a second `controlrod` typed there nested a second control room. The design is the committed spec (docs/superpowers/specs/2026-12-10-control-room-terminal-and-audit-slow-design.md §3) plus the owner's original conversation: a calm control room with a prompt bar and a coding session inside it.


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Bare `controlrod` signed in with the CLI token shows live work by title (no finished cards, no fake 0s, PENDING, CLEAR or WITHDRAWN): the CLI token may read /office/figures, /scrams, /usage, /usage/limits and /governance/matrix and /governance/oversight (GET only). A missing reading shows a dash or UNKNOWN. The prompt line is always visible; `c` opens the project's coding agent in the repo and `s` opens the shell, each marked by a banner and window title, and the control room comes back when it exits. A `controlrod` typed inside them says so instead of nesting. Approve, Return and SCRAM open the card in the app instead of claiming an action. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
