# Ship: Quiet patch checks for new packages and hidden text

Release decision: **waiting for the owner's yes.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge this PR (daemon/internal/runner/, tests/redteam/) (sole-maintainer sign-off) | Project chat updates listing the pull requests in flight that day, PR 457 among them, with an open card: "Merge PR 457 (new-package and hidden-text notes) when green?" | "Keep pushing these and expediting these. You have my merge permission on all of them." | 2026-12-11 11:04 America/New_York (2026-12-11 16:04 UTC) | Ben's message in the project chat, passed to this PR's thread | Recorded by the agent; not the maintainer's signature or initials | Recorded by the agent; not the maintainer's signature or initials |

- Rollback: revert; runs lose the two lines and fields, the AIBOM loses instruction_files, and the overrides go.
- Monitoring: the run log on the owner's Mac the next time an agent adds a package.
- Limits: unit-tested with synthetic patches; no live card run in the cloud session.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

At the end of each author run, the daemon reads the patch it already holds in memory: packages it adds to a manifest (npm, Go, PyPI, Cargo, RubyGems; version bumps and moved manifests left out) and added lines that hide characters from a reviewer (direction controls, zero-width, tag characters) each get one run-log line, names and a count in the flight record, and a row in `exceptions.csv` for hidden text; nothing holds the run. `controlrod aibom` lists the SHA-256 of each instruction file at the head commit (the first 200, with a warning when there are more). Red-team cases RT-030 and RT-031 are active with tests; RT-032 to RT-035 are recorded as pending. The critical cross-spawn advisory in build tooling is fixed by an override. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
