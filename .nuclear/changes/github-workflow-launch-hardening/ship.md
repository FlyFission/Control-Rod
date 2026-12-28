# Ship: GitHub workflow launch hardening, release SBOM attachment, and PR template

Release decision: **approved by the owner, 2026-12-27** (the table below); ready to merge on green CI.

- Rollback: revert the merge commit. No persistent data or schema changes.
- Monitoring: verify `ci.yml` (`web-e2e`) passes on this PR; verify `pages.yml` triggers on changes to `scripts/install.sh` or `apps/web/public/favicon.svg`; verify `desktop-installers.yml` `attach` job uploads `control-rod-sbom.cdx.json` and includes it in `SHA256SUMS` on the next draft release run.
- Limits: Not tested beyond static checks and PR CI: the `attach` job in `.github/workflows/desktop-installers.yml` is gated on `github.event_name != 'pull_request'` and is exercised on the next draft release or `workflow_dispatch` run; `pages.yml` push-path triggering is exercised on `main`.

## Signature

Recorded by the authoring agent, not signed for the owner.

| Field | Entry |
|---|---|
| Decision | Sole-maintainer sign-off for PR #589 trust-surface changes |
| Question | "Please reply with an explicit yes approving both PRs below: 1. PR #589 (trust surfaces: .github/workflows/pages.yml, .github/workflows/ci.yml, .github/workflows/desktop-installers.yml, .github/pull_request_template.md, unchanged since d08b5a32afc29aa0a71e7f88f95f27f253b44559)" |
| Answer | "yes" |
| Given | `2026-12-27T18:56:12-08:00` (chat session) |
| Head when asked | `fa517f221e90d96ee033f523bec64159ed0b6a5e` (trust-surface files unchanged since `d08b5a32afc29aa0a71e7f88f95f27f253b44559`) |
| Later changes | none to trust-surface files (`ship.md` only) |
| Limit | Covers only `.github/workflows/pages.yml`, `.github/workflows/ci.yml`, `.github/workflows/desktop-installers.yml`, and `.github/pull_request_template.md` at head `fa517f221e90d96ee033f523bec64159ed0b6a5e` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

All four `.github/` files are updated, all workflows parse as valid YAML with bounded timeouts, the change record passes `--strict-custody` and repo checks, CI passes on the draft PR, and the owner records sign-off before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
