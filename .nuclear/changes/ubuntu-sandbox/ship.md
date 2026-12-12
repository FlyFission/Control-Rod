# Ship: Control Rod on Ubuntu

Release decision: **owner said yes to building the plan, including the trust-surface edits, and yes to merging the reviewed pull request (#421, head e487916, CI green).**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Build plan v3: the 26.04 checker sandbox fix in `daemon/internal/runner/`, `scripts/lib/doctor.mjs`, and the installed-app proof in `.github/workflows/desktop-installers.yml` (sole-maintainer sign-off to edit) | Decision card: "Approve the Ubuntu 26.04 sandbox fix and the protected-file edits?" | "Yes, build it as planned" | 2026-12-10 21:26 America/New_York (2026-12-11 02:26 UTC) | Ben's project thread, decision card | Recorded by the agent; not the maintainer's signature or initials |
| Merge PR #421 (trust surfaces `daemon/internal/runner/`, `scripts/`, `.github/workflows/desktop-installers.yml`; accepts risk R-04) on the reviewed state e487916 (sole-maintainer sign-off) | Decision card: "Merge the Ubuntu app PR #421 into main?" | "Yes, merge it" | 2026-12-10 23:41 America/New_York (2026-12-11 04:41 UTC) | Ben's project thread, decision card | Recorded by the agent; not the maintainer's signature or initials |
| Merge PR #476 (trust surface `scripts/`: `scripts/cr.mjs` and new `scripts/lib/packaged-update.mjs`; `controlrod update` in the installed app prints the .deb upgrade command) on head ba1d30d plus this record (sole-maintainer sign-off) | Decision card: "Merge PR 476, which edits the protected scripts/ folder (cr.mjs, lib)?" | "Yes, merge it" | 2026-12-11 20:16 America/New_York (2026-12-12 01:16 UTC) | Ben's project thread, decision card | Recorded by the agent; not the maintainer's signature or initials |
| Merge PR #480 (trust surface `scripts/`: `cr.mjs`, `lib/update.mjs`, `lib/link.mjs`, `lib/doctor.mjs`, new `lib/toolchain.mjs`; update and the controlrod command use the Node the checkout needs, and update finds its tools and the release before stopping) on head 0d0ee0f plus this record, once CI is green (sole-maintainer sign-off) | Decision card: "Merge PR 480 once CI is green? It edits protected scripts/ (cr.mjs, lib)." | "Yes, merge on green" | 2026-12-11 21:15 America/New_York (2026-12-12 02:15 UTC) | Ben's project thread, decision card | Recorded by the agent; not the maintainer's signature or initials |
| Merge PR #485 (trust surface `scripts/`: `cr.mjs`, `lib/toolchain.mjs`; mise steps of update run without blocking the update lock) on head 1c78663 plus this record, once CI is green (sole-maintainer sign-off) | Decision card: "Merge PR 485 once CI is green? It edits protected scripts/ (cr.mjs, lib/toolchain.mjs)." (open), answered in words in the project chat | "Im going to bed you have my full permission to get all of this done and merge permissions for the next 12 hours" | 2026-12-11 22:47 America/New_York (2026-12-12 03:47 UTC) | Ben's project chat | Recorded by the agent; not the maintainer's signature or initials |
| Merge the follow-up PR for `controlrod update` restarting in the foreground (trust surface `scripts/lib/instance.mjs`: launcher identity read from /proc on Linux, so a clock jump after sleep or a narrow terminal no longer loses the launcher's mode), once CI is green (sole-maintainer sign-off) | Ben's standing yes in the project chat for tonight's in-flight fixes on this work | "Im going to bed you have my full permission to get all of this done and merge permissions for the next 12 hours" | 2026-12-11 22:47 America/New_York (2026-12-12 03:47 UTC), valid to 2026-12-12 15:47 UTC | Ben's project chat | Recorded by the agent; not the maintainer's signature or initials |

## Rollback and monitoring

- Rollback: revert the merge.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On stock Ubuntu 24.04 and 26.04 with the user-namespace restriction on, the installed .deb runs a sandboxed author and checker with no manual system step, proven by a CI job that gates the release attach; the website offers the Ubuntu and Windows downloads.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
