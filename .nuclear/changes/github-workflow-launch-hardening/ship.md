# Ship: GitHub workflow launch hardening, release SBOM attachment, and PR template

Release decision: **pending** (awaiting CI and final sole-maintainer sign-off on the opened PR head).

- Rollback: revert the merge commit. No persistent data or schema changes.
- Monitoring: verify `ci.yml` (`web-e2e`) passes on this PR; verify `pages.yml` triggers on changes to `scripts/install.sh` or `apps/web/public/favicon.svg`; verify `desktop-installers.yml` `attach` job uploads `control-rod-sbom.cdx.json` and includes it in `SHA256SUMS` on the next draft release run.
- Limits: Not tested beyond static checks and PR CI: the `attach` job in `.github/workflows/desktop-installers.yml` is gated on `github.event_name != 'pull_request'` and is exercised on the next draft release or `workflow_dispatch` run; `pages.yml` push-path triggering is exercised on `main`.

## Signature

Pending: final sole-maintainer sign-off on the opened PR head has not yet been requested or recorded.

| Field | Entry |
|---|---|
| Decision | Pending — merge draft PR touching `.github/workflows/pages.yml`, `.github/workflows/ci.yml`, `.github/workflows/desktop-installers.yml`, and `.github/pull_request_template.md` once CI is green |
| Question | Pending — to be asked against the opened PR number and head SHA |
| Answer | Pending |
| Given | Pending |
| Head when asked | Pending |
| Later changes | Pending |
| Limit | Pending |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

All four `.github/` files are updated, all workflows parse as valid YAML with bounded timeouts, the change record passes `--strict-custody` and repo checks, CI passes on the draft PR, and the owner records sign-off before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
