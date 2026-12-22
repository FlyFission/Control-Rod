# Ship: Control Rod's own programs start on macOS without the shell's secrets

Release decision: **merge to main once the owner's sign-off is recorded below.**

- **Decided:** merge the pull request that carries this record.
- **Not claimed:** independent review; the packaged desktop app's daemon is signed by the app build and does not get the restrict flag yet; a launcher started in the foreground straight from a shell keeps that shell's environment (everything it starts is clean).

## Earlier sign-off

Ben Huffer chose "Yes, merge PR 534 when green" (2026-12-22T13:56:27Z, head `1a0163d`). The automated review then found three gaps, fixed in `scripts/lib/stack-env.mjs` (home created before the secrets file; passphrase-style names still masked), its test, and `services/api/src/repo-git.ts` (host `gh` gets the handed-over token), so the yes is asked again.

## Signature

| Field | Entry |
|---|---|
| Decision | Merge #534 to main once CI is green, after review fixes |
| Question | 1: "Merge PR 534 when green, protected files: scripts/cr.mjs, scripts/lib/stack-env.mjs, scripts/lib/instance.mjs, scripts/test/stack-env.test.mjs, apps/desktop/src/main/lifecycle.ts, daemon/internal/runner/procinfo_linux_test.go?" 2: "Merge PR 534 when green, after review fixes to scripts/lib/stack-env.mjs and scripts/test/stack-env.test.mjs?" 3: "Merge PR 534 when green, with the one-line fix to scripts/cr.mjs?" Together they name every trust surface this PR changes; the files only question 1 names have not changed since it was asked |
| Answer | 1: Ben Huffer chose "Yes, merge PR 534 when green". 2: Ben Huffer chose "Yes, merge PR 534 when green". 3: Ben Huffer chose "Yes, merge PR 534 when green" |
| Given | 1: 2026-12-22T13:56:27Z, decision card in the project thread. 2: 2026-12-22T14:03:49Z, same thread. 3: 2026-12-22T14:24:13Z, same thread |
| Head when asked | 1: `1a0163d`. 2: `2ea5820`. 3: `12915ab` |
| Later changes | this Signature table, `scripts/cr.mjs` (background start passes the resolved home; asked again), `services/api/src/stack-secrets.ts` (not a trust surface: a handed-over database address is used only when the launch marked an external database), and a merge of main if main moved |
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
