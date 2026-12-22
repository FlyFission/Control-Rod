# Ship: Control Rod's own programs start on macOS without the shell's secrets

Release decision: **merge to main once the owner's sign-off is recorded below.**

- **Decided:** merge the pull request that carries this record.
- **Not claimed:** independent review; the packaged desktop app's daemon is signed by the app build and does not get the restrict flag yet; a launcher started in the foreground straight from a shell keeps that shell's environment (everything it starts is clean).

## Signature

| Field | Entry |
|---|---|
| Decision | Merge #534 to main once CI is green |
| Question | "Merge PR 534 when green, protected files: scripts/cr.mjs, scripts/lib/stack-env.mjs, scripts/lib/instance.mjs, scripts/test/stack-env.test.mjs, apps/desktop/src/main/lifecycle.ts, daemon/internal/runner/procinfo_linux_test.go?" (decision card in the owner's project thread "Stop cards reading other programs' secrets", 2026-12-22) |
| Answer | Ben Huffer chose "Yes, merge PR 534 when green" |
| Given | 2026-12-22T13:56:27Z (UTC) |
| Head when asked | `1a0163d` |
| Later changes | this Signature table only, and a merge of main if main moved |
| Limit | Covers the pull request as it stands when asked |
| Recorded by | The agent, from the owner's answer. No signature or initials are typed for the owner |

Rollback: revert the merge. No migration. A leftover `stack-secrets.json` is removed at the next start.

Monitoring after merge: macOS starts that stop with "The external database's address did not reach the control plane"; a tool on a card that fails for a missing environment variable; `warn  the run daemon could not be signed` at build.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 and FR-02 are met: on macOS the launcher, control plane, database and run daemon start without the shell's secrets, the control plane still gets the ones it uses, and other platforms are unchanged; the scripts, API and desktop suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
