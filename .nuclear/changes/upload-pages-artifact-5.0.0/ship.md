# Ship: upload-pages-artifact v5.0.0 pin bump

Release decision: **approved for merge: signed by the sole maintainer's recorded yes (see Signature).**

- **Proposed:** squash-merge pull request #408.
- **Not claimed:** a review of the upstream action's code.

## Signature

Recorded under [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

| Field | Entry |
|---|---|
| Decision | Approve: pull request #408 as it stood at `4447a146` |
| Trust-surface files | `.github/workflows/pages.yml` |
| Question | The paragraph quoted word for word below, asked in the owner's omp session for working through the open pull requests on 2026-12-10, before 14:18 UTC (09:18 America/New_York) |
| Answer | "Yes to #407 and #408, merge #407 first. Run CI on #410 first, and if it's green I approve that too.", Ben Huffer, project owner and sole maintainer, in the same session, 2026-12-10, after the question and before 14:18 UTC; the chat does not carry a finer timestamp |
| Head when asked | `4447a146`, the Dependabot head. After the yes, only this record was added; it touches nothing in `.github/` |
| Recorded by | An agent working for the owner in that session, from the owner's answer. Ben Huffer did not write this entry, and no signature or initials were typed for him |

The question, word for word:

> #407 (`actions/deploy-pages` to 5.0.1, `.github/workflows/pages.yml`), #408 (`actions/upload-pages-artifact` to 5.0.0, `.github/workflows/pages.yml`) and #410 (`jdx/mise-action` to 5.5.0 in `.github/workflows/ci.yml`, `desktop-installers.yml`, `pages.yml`, `platforms.yml` and `readme-shots.yml`, plus three README screenshots) each change a trust surface. Do you approve merging each of them?

## Rollback and monitoring

Rollback: revert the merge, which restores the previous pin. Watch the `pages` run that the merge starts on `main`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

The `actions/upload-pages-artifact` pin is v5.0.0 in `pages.yml`, CI is green on the pull request's head, the owner's yes is recorded in the Signature table, and nothing else in `.github/` changes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
