# Ship: Downloadable, signed macOS app

Release decision: **owner signed off on `.github/workflows/desktop-dmg.yml`; merge on green CI after review.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Add `.github/workflows/desktop-dmg.yml` in PR #301 (sole-maintainer sign-off) | "I need one yes from you: reply "yes to PR 301 adding .github/workflows/desktop-dmg.yml". [...] PR: https://github.com/FlyFission/Control-Rod/pull/301" | "Yes" | 2026-12-03 15:50 America/New_York (20:50 UTC) | Ben's project thread with the agent | Recorded by the agent; not the maintainer's signature or initials |
| Run `apps/desktop/verify-dmg.mjs` in `.github/workflows/desktop-dmg.yml` before the upload, and attach `SHA256SUMS` to releases (follow-up to PR #302, sole-maintainer sign-off) | Decision card: "Merge PR 302 when green, and add the .dmg check to CI?" (option: "I merge PR 302 once CI is green, then add the .dmg check and SHA256SUMS to the release workflow (.github/, a protected file) as a tiny follow-up PR.") | Chose "Yes to both" | 2026-12-05 07:07 America/New_York (12:07 UTC) | Ben's project thread with the agent | Recorded by the agent; not the maintainer's signature or initials |

## Rollback and monitoring

- Rollback: revert the merge. Builds return to ad-hoc only, and no data is involved.
- Monitoring: the first release run's "Check the signature" step should say that Gatekeeper accepts the app.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`macSigning()` signs ad-hoc with no certificate and with a Developer ID under the hardened runtime when `CSC_LINK` or `CSC_NAME` is set, with the entitlements file in place (`apps/desktop/test/packaging.test.ts`). Once the owner signs off on `.github/workflows/desktop-dmg.yml`, its pull request run builds an ad-hoc .dmg on both Mac runners. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
