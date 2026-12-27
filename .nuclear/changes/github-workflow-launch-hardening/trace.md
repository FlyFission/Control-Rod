# Trace: GitHub workflow launch hardening, release SBOM attachment, and PR template

| Need | Code | Test |
| --- | --- | --- |
| Redeploy Pages when `scripts/install.sh` or `apps/web/public/favicon.svg` changes | `.github/workflows/pages.yml` (`on.push.paths`) | YAML parse check, `tools/check_workflow_timeouts.py` |
| Pin `mise` version and disable persisted git credentials in `web-e2e` | `.github/workflows/ci.yml` (`web-e2e` job) | YAML parse check, `tools/check_workflow_timeouts.py`, CI `web-e2e` run on PR |
| Prevent literal glob expansion and attach CycloneDX SBOM + checksum to desktop releases | `.github/workflows/desktop-installers.yml` (`attach` job) | YAML parse check, `tools/check_workflow_timeouts.py`, `anchore/sbom-action` `action.yml` inspection at pinned SHA |
| Align PR template with `docs/collaboration.md` (linked issue, agent disclosure, trust surface, evidence) | `.github/pull_request_template.md` | Manual diff review against `docs/collaboration.md` lines 12 and 54 |
| Change record validity and custody | `.nuclear/changes/github-workflow-launch-hardening/` | `.ng/tools/ng.py validate --strict-custody`, `tools/check_owner_decisions.py`, `tools/check_evidence_manifest.py`, `tools/check_public_claims.py` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

All four `.github/` files are updated, all workflows parse as valid YAML with bounded timeouts, the change record passes `--strict-custody` and repo checks, CI passes on the draft PR, and the owner records sign-off before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
