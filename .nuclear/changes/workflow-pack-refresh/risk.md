# Risk: Refresh the workflow packs and add an on-demand refresh command

- R-01: upstream text carries instructions a run must not follow. The changed files of the skills our stages ship were read. Superpowers now tells an executor to create a branch, and lets brainstorming build a one-file tool at once; the author card already forbids branches, and the intake card now says those shortcuts do not apply.
- R-02: licence. The three moved upstreams kept their MIT `LICENSE` unchanged. The command stops if an author's `LICENSE` differs from the one we ship. It cannot see third-party text inside a new skill, so a person still reads added skills.
- R-03: a pack grows past what a run can use. Budgets are re-measured in the same command. Cloudflare's pack is held: its newer versions need helper scripts we do not ship.
- R-04: the command fetches from the network. It fetches only the pinned GitHub addresses, as Git objects into a temporary folder; no upstream file is checked out or run. It runs only when a person starts it.
- Trust surface: `scripts/` (CODEOWNERS). Sign-off in [ship](ship.md).

## Selected mode

- **Mode:** Standard
- Basis: generated Markdown from pinned sources plus a maintenance script; reversible by revert, no migration.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Superpowers, Pocock and Agent Skills sit at their authors' newest commits and pass `--check`; every stage skill resolves; one command refreshes the packs on request, with a dry run; the pack, API and web tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
