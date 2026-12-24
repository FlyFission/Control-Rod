# Trace: Record real card runs in the governance flight recorder

| Need | Code | Test |
| --- | --- | --- |
| Every run recorded, metadata only, chain valid, file 0600 | runner/flight.go recordRunStart/recordRunEnd, daemon.go execute (shared by Handle and Execute) | flight_test.go TestFlightRecorderRecordsARunAndItsInstructionEdits; runner_test.go TestDaemonRunsAFakeJobEndToEnd (a run claimed by the daemon loop) |
| Chain resumes across daemon restarts | governance.OpenFlightRecorder | flight_test.go TestFlightRecorderResumesTheChainAcrossDaemons |
| Recorder failure never fails a run | runner/flight.go recordFlight | flight_test.go TestABrokenFlightRecorderNeverFailsTheRun |
| Firewall line on instruction edits only | runner/flight.go firewallNotice, daemon.go after worktreePatch | TestFirewallNoticeNamesInstructionFilesOnly, TestRedTeamFirewallPathTricks (RT-027) |
| Edited log refused; forged tombstone fails | governance.VerifyChain | TestRedTeamTamperedFlightLogIsRefused (RT-028), TestRedTeamForgedSpillageTombstoneFails (RT-029) |
| audit reads the daemon log by default | cmd/controlrod/governance_cmd.go defaultFlightLog | TestAuditStatusReadsTheDaemonFlightLogByDefault |
| Routes match the contract | spec/governance.tsp | services/api/test/governance.test.ts "answers every governance route in the shape spec/governance.tsp declares" |
| Ontology checked in CI | ci.yml gates | tools/test_check_governance_ontology.py |
| Framework IDs real; 171 IDs derived, not typed | tools/check_governance_ontology.py check_framework_ids, write_derived; governance/frameworks/ | test_framework_ids_reject_withdrawn_and_hand_typed_pointers, test_derived_171_follows_the_official_mapping, test_write_derived_fixes_pointers_and_keeps_layout |
| Matrix evidence export | governance/matrix_export.go, cmd/controlrod audit export | matrix_export_test.go TestMatrixEvidenceCSVJoinsBySP80053ControlID |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every card run the daemon executes appends a start, touched-files, firewall (when an author patch edits agent-loaded files) and end event to `~/.controlrod/flight-recorder/flight.jsonl`, metadata only; a recorder failure never fails a run; `controlrod tui|audit|aibom|firewall-check|overlay` work from any folder and `audit` reads that log by default; the four governance routes are in the TypeSpec contract and real responses validate against it; CI runs `check_governance_ontology.py`; RT-027 to RT-029 are active with tests; ontology framework IDs are checked against pinned NIST lists and SP 800-171 Rev. 3 IDs are derived from the official mapping; `audit export` writes `matrix-evidence.csv`; tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
