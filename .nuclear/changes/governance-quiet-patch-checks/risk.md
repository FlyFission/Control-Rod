# Risk: Quiet patch checks for new packages and hidden text

- **A check slows or fails a run.** Both checks read the patch text the daemon already holds in memory (the run-log line and the flight record each read it once); neither returns an error or holds the run. A broken flight recorder never fails a run (ADR 0027).
- **False alarms.** Version bumps and moved manifests are not reported as new packages; lockfiles, go.mod `// indirect` and `replace` lines, npm `engines`/`volta`/`overrides` objects and pyproject arrays other than dependency lists are skipped when the hunk shows the object or table name; a hunk that starts inside one reads stricter patterns (tool names skipped, values shaped like versions) and can still name an override. Ordinary text stays quiet: emoji joined by ZWJ, ZWJ and ZWNJ inside words in scripts such as Persian or Hindi, one variation selector after the character it styles, flag tag sequences, a soft hyphen inside a word, a Hangul filler beside Hangul, and a byte order mark at the start of a file. A run of selectors, or one with nothing to style, is reported. A false line costs a glance, never a hold.
- **Missed cases.** The package read follows each manifest's tables and blocks line by line (pyproject PEP 621 and Poetry, Cargo inline, workspace and `[dependencies.x]` forms, requirements files with markers and comments) and can still miss unusual layouts; it informs a reviewer and makes no safety claim.
- **Content reaching the flight log.** Only package names and a count of hidden lines are kept, never patch text (metadata-only mode).
- **Override breaks desktop builds.** cross-spawn 7.1 and minimatch 11.0.10 are the same majors; the installer workflow builds every platform on this PR.
- **Trust surfaces:** daemon/internal/runner/ and tests/redteam/. Owner's yes recorded in ship.md before merge.

## Selected mode

- **Mode:** Standard
- Basis: informational lines and records only; revert removes them.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

At the end of each author run, the daemon reads the patch it already holds in memory: packages it adds to a manifest (npm, Go, PyPI, Cargo, RubyGems; version bumps and moved manifests left out) and added lines that hide characters from a reviewer (direction controls, zero-width, tag characters) each get one run-log line, names and a count in the flight record, and a row in `exceptions.csv` for hidden text; nothing holds the run. `controlrod aibom` lists the SHA-256 of each instruction file at the head commit (the first 200, with a warning when there are more). Red-team cases RT-030 and RT-031 are active with tests; RT-032 to RT-035 are recorded as pending. The critical cross-spawn advisory in build tooling is fixed by an override. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
