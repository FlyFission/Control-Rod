# Plan: GitHub sign-off status

1. Map each sign-off reason to a commit status in `services/api/src/sign-off-status.ts`.
2. Post that status to `https://api.github.com/repos/{owner}/{repo}/statuses/{sha}` with a token read from `~/.controlrod/github-status.token`.
3. Call it after a decision, after an author or pre-check run is queued, and when a succeeded run reports a later checkout head.
4. Document the required-check step in `docs/getting-started.md`.
5. Do not edit `.github/`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

1. The mocked endpoint sees every state in the issue.
2. No trust surface is edited.

## Source-lineage note

Local engineering evidence under the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
