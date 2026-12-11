# Plan: Quiet patch checks for new packages and hidden text

1. daemon/internal/governance/patchscan.go: ScanPatch reads a unified diff for new manifest dependencies and hidden characters, with file and line; Notice words the one run-log line.
2. daemon/internal/runner/flight.go and daemon.go: an author run's patch gets the line beside the firewall line; session_end records new_packages and hidden_characters.
3. daemon/internal/governance/views_export.go: exceptions.csv lists a run whose added text hides characters.
4. daemon/internal/governance/aibom.go and cmd/controlrod: instruction_files with each file's SHA-256 at the head commit; CR-MEM-01 added to the AIBOM's controls when present.
5. tests/redteam/catalog.yaml: RT-030 and RT-031 active; RT-032 to RT-035 pending.
6. pnpm-workspace.yaml: overrides for cross-spawn and minimatch.
7. governance/ontology.json notes (CR-SUP-01, CR-MEM-03) and governance/README.md.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

At the end of each author run, the daemon reads the patch it already holds in memory: packages it adds to a manifest (npm, Go, PyPI, Cargo, RubyGems; version bumps and moved manifests left out) and added lines that hide characters from a reviewer (direction controls, zero-width, tag characters) each get one run-log line, names and a count in the flight record, and a row in `exceptions.csv` for hidden text; nothing holds the run. `controlrod aibom` lists the SHA-256 of each instruction file at the head commit (the first 200, with a warning when there are more). Red-team cases RT-030 and RT-031 are active with tests; RT-032 to RT-035 are recorded as pending. The critical cross-spawn advisory in build tooling is fixed by an override. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
