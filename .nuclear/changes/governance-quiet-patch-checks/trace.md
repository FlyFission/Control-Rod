# Trace: Quiet patch checks for new packages and hidden text

| Need | Code | Test |
| --- | --- | --- |
| New packages found per manifest; version bumps, lockfiles, scripts and in-hunk "+++" lines ignored | governance/patchscan.go ScanPatch | patchscan_test.go TestScanPatchFindsNewPackagesNotVersionBumps, TestScanPatchReadsEachManifestLayout |
| Hidden characters found with file and line; ordinary emoji and accents quiet | governance/patchscan.go hiddenKind | patchscan_test.go TestScanPatchFindsHiddenCharactersWithTheirLine, TestScanPatchIsQuietOnOrdinaryChanges, TestHiddenKindLeavesOrdinaryTextQuiet |
| One run-log line and flight-record fields, no hold (RT-030, RT-031) | runner/flight.go patchScanNotice, recordRunEnd | runner/flight_test.go TestPatchScanNoticeAndFlightRecordNameNewPackagesAndHiddenText |
| Hidden text listed in exceptions.csv | governance/views_export.go ExceptionsCSV | views_export_test.go TestExceptionsListFailuresStopsAndFirewallNotesOnly |
| Instruction files fingerprinted in the AIBOM | cmd/controlrod instructionFilesAt; governance/aibom.go | governance_cmd_test.go TestAIBOMFingerprintsTheInstructionFilesAtHead |
| Red-team cases well formed | tests/redteam/catalog.yaml | tools/check_redteam.py |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

At the end of each author run, the daemon reads the patch it already holds in memory: packages it adds to a manifest (npm, Go, PyPI, Cargo, RubyGems; version bumps and moved manifests left out) and added lines that hide characters from a reviewer (direction controls, zero-width, tag characters) each get one run-log line, names and a count in the flight record, and a row in `exceptions.csv` for hidden text; nothing holds the run. `controlrod aibom` lists the SHA-256 of each instruction file at the head commit (the first 200, with a warning when there are more). Red-team cases RT-030 and RT-031 are active with tests; RT-032 to RT-035 are recorded as pending. The critical cross-spawn advisory in build tooling is fixed by an override. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
