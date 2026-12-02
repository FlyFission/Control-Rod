# Ship: CI that tests what users run

Release decision: **approved by the owner** on 2026-12-01 (see Signature below); merge once CI is green on this head.

- Rollback: revert the merge. No data or migration.
- Monitoring after merge: the three new jobs (`kernel-wasm`, `product`, `gates`) pass on main; then the owner adds them to the branch protection rule (docs/collaboration.md, Branch protection).
- Limits: the new jobs were not run on GitHub before this record; the kernel table pins today's decisions, which the floor checks cross-check but do not prove; the readme-shots gap is documented, not closed.

## Signature

| Field | Entry |
|---|---|
| Decision | **Approved.** Merge of pull request #260 with its trust-surface changes. Recorded by the agent (Claude); not the owner's signature. |
| Question | "Sign-off for PR #260 (CI installs and starts the app, rebuilds the kernel, runs the repo gates). It changes these trust surfaces: .github/workflows/ci.yml, platforms.yml, readme-shots-commit.yml, .github/CODEOWNERS, .github/pull_request_template.md, .github/ISSUE_TEMPLATE/bug.yml and change.yml, scripts/cr.mjs, scripts/build-kernel-wasm.sh, scripts/test/ (new doctor test), and kernel/tests/ (a new transition-table test, no decision code). Do you sign off on merging #260 as it stands at its current head?" |
| Answer | "Yes, sign off and merge" (option chosen in the owner's chat with the agent) |
| When and where | 2026-12-01 9:59 PM America/New_York (UTC-05:00), the owner's Claude Code session with the agent |
| Head when asked | `10757874089436e665f8c512194c6bcb7b26c978` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

CI installs and starts Control Rod as an ordinary user and checks that it answers and stops; rebuilds the WebAssembly kernel and fails on any difference; runs the repository's own checks, the doctor tests, the kernel decision table in Rust and WebAssembly, and the daemon tests under the race detector; and runs the API tests on the bundled PostgreSQL without compiling one. Every gate that failed on main passes, and no gate is weakened. The owner signs the `.github/` and other trust-surface changes before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
