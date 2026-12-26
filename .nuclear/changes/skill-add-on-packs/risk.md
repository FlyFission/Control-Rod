# Risk: Ship agent-skills and Cloudflare security-audit as add-on packs

- R-01: upstream text carries instructions a run must not follow (sub-agents, pushing, installs, live questions). The skills were read in full for #291; the one-skill-per-job check refuses conflicting rules and warns on each unmet need before a run (`skill-jobs.json`). The brief and the daemon's confinement still govern what a run may do.
- R-02: a tampered pack file reaches a run. Every file is checked against the manifest digest and the manifest against `lock.json` before use; a mismatch blocks the run and marks the lane with its error.
- R-03: licence. Both upstreams are MIT; only their Markdown and `LICENSE` ship, recorded in `THIRD_PARTY_NOTICES.md` and `third_party/licenses/`.
- R-04: brief size. Add-on skills ship as input files, not inline in the brief; no preset places them, so the measured stage budgets are unchanged.
- Trust surface: `scripts/` (CODEOWNERS). Sign-off in [ship](ship.md).

## Selected mode

- **Mode:** Standard
- Basis: additive packs and an additive loader path; reversible by revert, no migration.
## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Both packs generate from their pins and pass `--check`; the editor offers them as lanes; a run ships the files of each add-on skill its stage names, checked against the manifest; API and web typecheck and tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
