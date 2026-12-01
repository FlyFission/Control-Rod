# Ship: mise-action v5.3.0 pin bump

Release decision: **approved for merge: signed by the sole maintainer's recorded yes (see Signature), once CI is green.**

- **Proposed:** squash-merge pull request #245.
- **Not claimed:** a review of the upstream action's code.

## Signature

Recorded under [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

| Field | Entry |
|---|---|
| Decision | Approve: pull request #245 as it stood at `f3c147e3` |
| Trust-surface files | `.github/workflows/ci.yml`, `.github/workflows/platforms.yml`, `.github/workflows/readme-shots.yml` |
| Question | The paragraph quoted word for word below, asked in the owner's OpenCode session for working through the open pull requests on 2026-11-29 at about 02:05 UTC (9:05 PM EST on 2026-11-28) |
| Answer | "Yes", Ben Huffer, project owner and sole maintainer, in the same session, 2026-11-29 02:07 UTC (9:07 PM EST on 2026-11-28, America/New_York) |
| Head when asked | `f3c147e3`, the Dependabot head `ab888955` with `main` (`cab93de5`) merged in, not yet pushed. After the yes, this record was added (`b5c13a15`), and the readme-shots workflow then committed a second screenshot refresh (`0308b388`) that touches five files in `docs/assets/readme/app/` (board, inbox, office, packages, workflow) and nothing in `.github/`. The PR's diff in `.github/` against `main` is unchanged: the same nine pin lines (E-02) |
| Recorded by | An agent working for the owner in that session, from the owner's answer. Ben Huffer did not write this entry, and no signature or initials were typed for him |

The question, word for word:

> #245 needs your recorded yes. It touches a trust surface, `.github/workflows/`. It bumps the `jdx/mise-action` pin to v5.3.0 (`924e7c58`, verified as the upstream v5.3.0 tag) in nine lines across `.github/workflows/ci.yml`, `.github/workflows/platforms.yml` and `.github/workflows/readme-shots.yml`, from v5.2.9 in seven lines and v5.2.7 in two. It also refreshes four screenshots in `docs/assets/readme/app/` (board, inbox, office, workflow). Do you approve merging PR #245?

## Rollback and monitoring

Rollback: revert the merge, which restores the v5.2.9 and v5.2.7 pins. Watch the next CI runs on `main`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

The `jdx/mise-action` pin is v5.3.0 in `ci.yml`, `platforms.yml` and `readme-shots.yml`, CI is green on the pull request's head, the owner's yes is recorded in the Signature table, and nothing else in `.github/` changes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
