# Plan: Record real card runs in the governance flight recorder

1. daemon/internal/runner/flight.go: open the recorder on first use in the daemon home; record start, touched files, firewall event and end around Execute; the firewall run-log line after the author's patch is read.
2. daemon/cmd/controlrod: `audit` reads the daemon's log by default; `CONTROLROD_ONTOLOGY` names the ontology so commands work from any folder.
3. scripts/cr.mjs: forward tui, audit, aibom, firewall-check and overlay to the daemon binary with the ontology path.
4. spec/governance.tsp: the four read-only routes and their models; regenerate.
5. .github/workflows/ci.yml: run check_governance_ontology.py in the gates job.
6. tests/redteam/catalog.yaml: RT-027 to RT-029, active with tests.
7. docs/adr/0027: the decision.
8. governance/frameworks/: pinned NIST ID lists (active SP 800-53 Rev. 5, AI RMF 1.0, official SP 800-171 Rev. 3 mapping); the ontology check rejects IDs not in them and derives SP 800-171 IDs (`--write-derived`). Fixes found: DM-2 (Rev. 4, not in Rev. 5) dropped from CR-FLW-02; 25 controls' SP 800-171 IDs rewritten from the mapping, including 2 withdrawn IDs (03.13.02, 03.05.10).
9. `controlrod audit export` adds `matrix-evidence.csv`, one row per SP 800-53 control, for joining to a client control matrix.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every card run the daemon executes appends a start, touched-files, firewall (when an author patch edits agent-loaded files) and end event to `~/.controlrod/flight-recorder/flight.jsonl`, metadata only; a recorder failure never fails a run; `controlrod tui|audit|aibom|firewall-check|overlay` work from any folder and `audit` reads that log by default; the four governance routes are in the TypeSpec contract and real responses validate against it; CI runs `check_governance_ontology.py`; RT-027 to RT-029 are active with tests; ontology framework IDs are checked against pinned NIST lists and SP 800-171 Rev. 3 IDs are derived from the official mapping; `audit export` writes `matrix-evidence.csv`; tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
