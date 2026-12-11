# Basis: Record real card runs in the governance flight recorder

**Date:** 2026-12-11

PR #414 (the owner's Antigravity session, Dec 10) built the governance ontology, flight recorder, instruction firewall, AIBOM and terminal control room as libraries and commands. Its wave 4, which connects them to real runs, was planned in that session and never pushed. On Dec 11 the owner asked Claude to take the work over and continue it.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
| --- | --- | --- | --- | --- | --- |
| D1 | Continue the governance work from #414 | "Do you have enough info to take it over and continue? Please do I also wanna spend a lot of good time making our terminal really good" | 2026-12-11, project chat | Build wave 4 (this record), then wave 5 | Merging; that needs the yes in ship.md |
| D2 | Plan first, and check the ai-governance repository for additions | "Plan it out with excellence.  Also you have access to our ai-governance repo so feel free to do another pass to catch any high value additions to the plan" | 2026-12-11, project chat | Plan doc https://claude.ai/artifact/5RcjCZUpJFioxykeeLvina | Building the additions here; they are a separate PR |
| D3 | No coding overhead | "I dont want to add overhead burden to coding, so dont add bells and whistles to gemini’s plan (neon reasoning high) unless we know they add significant value." | 2026-12-11, project chat | Recording never blocks or prompts; the firewall adds one log line, not a hold | Anything that adds a step to a card run |
| D5 | Additions from the ai-governance pass: correct framework IDs and add a matrix export | none: authoring agent's choice, open to the owner | 2026-12-11, plan doc | Both run only on demand or in CI, so they add nothing to coding (D3) | Other additions in the plan's "left out" list |
| D4 | Firewall informs instead of holding the card | none: authoring agent's choice, open to the owner | 2026-12-11, this record | Follows D3; merge stays the person's call | A blocking hold |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every card run the daemon executes appends a start, touched-files, firewall (when an author patch edits agent-loaded files) and end event to `~/.controlrod/flight-recorder/flight.jsonl`, metadata only; a recorder failure never fails a run; `controlrod tui|audit|aibom|firewall-check|overlay` work from any folder and `audit` reads that log by default; the four governance routes are in the TypeSpec contract and real responses validate against it; CI runs `check_governance_ontology.py`; RT-027 to RT-029 are active with tests; ontology framework IDs are checked against pinned NIST lists and SP 800-171 Rev. 3 IDs are derived from the official mapping; `audit export` writes `matrix-evidence.csv`; tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
