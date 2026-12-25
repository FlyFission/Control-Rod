# Risk: Ignore TypeScript 7 and Mermaid 13 in Dependabot until the toolchain and the offline-assets rule catch up

- The rules hide every TypeScript 7 and Mermaid 13 release, including a later one that fixes the breakage. Mitigation: each rule carries a drop-when comment, and the triage comments on #572 and #573 name what unblocks them.
- A `dependabot.yml` mistake could stop updates for the whole npm entry. Mitigation: the edit appends two keyed entries to the existing `ignore` list, and the file parses as YAML.

## Selected mode

- **Mode:** Standard
- Basis: two dependency version ranges, reversible by revert, but it edits `.github/dependabot.yml`, a trust surface.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Dependabot's next weekly npm run proposes neither a TypeScript 7 bump nor a Mermaid 13 bump.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
