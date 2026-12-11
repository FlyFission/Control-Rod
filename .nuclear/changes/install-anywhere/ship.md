# Ship: install Control Rod in one line

Release decision: **waiting on the owner's yes to merge (trust surfaces `scripts/`, `.github/`, `apps/desktop/electron-builder.config.mjs`).**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge this change (sole-maintainer sign-off) | Pending | Pending | Pending | Ben's project thread, decision card | Recorded by the agent; not the maintainer's signature or initials |

## Rollback and monitoring

- Rollback: revert the merge; the website stops serving `install.sh` on the next deploy.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Following the published directions on a clean Mac, Ubuntu 24.04/26.04 or Windows (Ubuntu on WSL) ends with the app installed and a working `controlrod` command, from one line; CI proves the line against every built .deb and .dmg before a release gets them.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
