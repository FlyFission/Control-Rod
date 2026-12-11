# Risk: Record real card runs in the governance flight recorder

- **A recorder fault stops work.** Every recorder error is caught and logged; the run continues (flight_test.go "a broken flight recorder never fails the run").
- **An agent rewrites the record.** The log lives in the daemon home, which every sandbox denies (sandbox.go DaemonHome), and is hash chained; an edited log is refused for appends (RT-028).
- **Sensitive content in the log.** Metadata-only mode: paths, digests and counts. The test checks a patch body never reaches the log.
- **Noise on ordinary code.** The firewall line fires only for agent-loaded files, hooks, MCP config and CI workflows (test with ordinary code stays silent).
- **Contract drift.** The governance routes are now in spec/ and a test validates real responses against the generated OpenAPI.
- **Trust surfaces:** daemon/internal/runner/, scripts/, spec/, .github/workflows/ci.yml, tests/redteam/, docs/adr/. Owner's yes recorded in ship.md before merge.

## Selected mode

- **Mode:** Standard
- Basis: additive recording and read-only routes; revert removes them with no data migration.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every card run the daemon executes appends a start, touched-files, firewall (when an author patch edits agent-loaded files) and end event to `~/.controlrod/flight-recorder/flight.jsonl`, metadata only; a recorder failure never fails a run; `controlrod tui|audit|aibom|firewall-check|overlay` work from any folder and `audit` reads that log by default; the four governance routes are in the TypeSpec contract and real responses validate against it; CI runs `check_governance_ontology.py`; RT-027 to RT-029 are active with tests; ontology framework IDs are checked against pinned NIST lists and SP 800-171 Rev. 3 IDs are derived from the official mapping; `audit export` writes `matrix-evidence.csv`; tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
