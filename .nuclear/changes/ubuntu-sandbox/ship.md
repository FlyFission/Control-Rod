# Ship: Control Rod on Ubuntu

Release decision: **owner said yes to building the plan, including the trust-surface edits; merge needs his yes on the reviewed pull request.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Build plan v3: the 26.04 checker sandbox fix in `daemon/internal/runner/`, `scripts/lib/doctor.mjs`, and the installed-app proof in `.github/workflows/desktop-installers.yml` (sole-maintainer sign-off to edit) | Decision card: "Approve the Ubuntu 26.04 sandbox fix and the protected-file edits?" | "Yes, build it as planned" | 2026-12-10 21:26 America/New_York (2026-12-11 02:26 UTC) | Ben's project thread, decision card | Recorded by the agent; not the maintainer's signature or initials |

## Rollback and monitoring

- Rollback: revert the merge.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On stock Ubuntu 24.04 and 26.04 with the user-namespace restriction on, the installed .deb runs a sandboxed author and checker with no manual system step, proven by a CI job that gates the release attach; the website offers the Ubuntu and Windows downloads.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
