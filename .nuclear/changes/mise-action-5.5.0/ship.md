# Ship: mise-action v5.5.0 pin bump

Release decision: **approved for merge: signed by the sole maintainer's recorded yes (see Signature), given on the owner's condition that CI is green, which it was (E-01).**

- **Proposed:** squash-merge pull request #410.
- **Not claimed:** a review of the upstream action's code.
- **Not claimed:** that the three refreshed screenshots were reviewed beyond a look at the control-room one, which shows the seat strip merged in #362.

## Signature

Recorded under [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

| Field | Entry |
|---|---|
| Decision | Approve: pull request #410 as it stood at `ad79bee3` |
| Trust-surface files | `.github/workflows/ci.yml`, `.github/workflows/desktop-installers.yml`, `.github/workflows/pages.yml`, `.github/workflows/platforms.yml`, `.github/workflows/readme-shots.yml` |
| Question | The paragraph quoted word for word below, asked in the owner's omp session for working through the open pull requests on 2026-12-10, before 14:18 UTC (09:18 America/New_York) |
| Answer | "Yes to #407 and #408, merge #407 first. Run CI on #410 first, and if it's green I approve that too.", Ben Huffer, project owner and sole maintainer, in the same session, 2026-12-10, after the question and before 14:18 UTC; the chat does not carry a finer timestamp |
| Head when asked | `ad79bee3`. The yes was conditional on green CI for this head. The head had no CI (its last commit came from the readme-shots bot), so CI was started by hand on the branch (`workflow_dispatch`, run 48566153223) and all 11 jobs succeeded. After the yes, this record was added (`0f641fd7`) and the readme-shots bot then committed two screenshots (`f4386f24`, the head that merged, with no CI before the merge; see verification E-05); neither touches anything in `.github/` |
| Recorded by | An agent working for the owner in that session, from the owner's answer. Ben Huffer did not write this entry, and no signature or initials were typed for him |

The question, word for word:

> #407 (`actions/deploy-pages` to 5.0.1, `.github/workflows/pages.yml`), #408 (`actions/upload-pages-artifact` to 5.0.0, `.github/workflows/pages.yml`) and #410 (`jdx/mise-action` to 5.5.0 in `.github/workflows/ci.yml`, `desktop-installers.yml`, `pages.yml`, `platforms.yml` and `readme-shots.yml`, plus three README screenshots) each change a trust surface. Do you approve merging each of them?

## Rollback and monitoring

Rollback: revert the merge, which restores the v5.4.0 and v5.3.0 pins. Watch the `pages` run that the merge starts on `main`, and the next runs of the other workflows.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

The `jdx/mise-action` pin is v5.5.0 in `ci.yml`, `desktop-installers.yml`, `pages.yml`, `platforms.yml` and `readme-shots.yml`, CI is green on the pull request's head, the owner's yes is recorded in the Signature table, and nothing else in `.github/` changes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
