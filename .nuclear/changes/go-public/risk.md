# Risk: Get the repo and first run ready for new people

- A checker could miss context an author's note would have given, such as why a finding was disputed. Mitigation: the last check's findings, the test results and the whole change still reach it, and the person sees every note.
- A deliverable that is itself named `SUMMARY.txt`, `CHOICES.json` or `RESPONSE.md` at the top level would not reach the checker as a deliverable. Mitigation: these names are already reserved for the author's notes, and files changed in a repository reach the checker through the patch.
- `doctor` could hide a real problem on a packaged install. Mitigation: only the four build tools are skipped there; every other row still runs.

## Selected mode

- **Mode:** Standard
- Basis: small, reversible by revert, but it changes what the independent check receives and edits `scripts/`, a trust surface.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The public pages match what the code does, `controlrod doctor` is right on a packaged install, and no checker input holds the author's notes about its own work.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
