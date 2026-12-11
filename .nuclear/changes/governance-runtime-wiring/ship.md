# Ship: Record real card runs in the governance flight recorder

Release decision: **approved by the owner; merge on green.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge this PR (runner, scripts, spec, CI, red-team catalog, ADR 0027) after #414 (sole-maintainer sign-off) | Thread reply: "PR #419 is green: all 15 CI checks pass and it has no conflicts. It's ready whenever you want to merge it, after #414 and with your yes." | "Yes, continue." | 2026-12-10 19:53 America/New_York (2026-12-11 00:53 UTC) | Ben's reply in the project thread "Continue the Gemini governance work" | Recorded by the agent; not the maintainer's signature or initials |

- Rollback: revert; runs stop being recorded and the routes leave the contract. The log file stays and remains verifiable.
- Monitoring: `controlrod audit status` after the first card run shows a valid chain.
- Limits: unit and API tests only until a real card runs on the owner's Mac.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every card run the daemon executes appends a start, touched-files, firewall (when an author patch edits agent-loaded files) and end event to `~/.controlrod/flight-recorder/flight.jsonl`, metadata only; a recorder failure never fails a run; `controlrod tui|audit|aibom|firewall-check|overlay` work from any folder and `audit` reads that log by default; the four governance routes are in the TypeSpec contract and real responses validate against it; CI runs `check_governance_ontology.py`; RT-027 to RT-029 are active with tests; ontology framework IDs are checked against pinned NIST lists and SP 800-171 Rev. 3 IDs are derived from the official mapping; `audit export` writes `matrix-evidence.csv`; tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
