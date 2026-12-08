# Ship: first run needs no passkey while passkeys are off

Release decision: **merge to main, on the owner's sign-off recorded below.**

- **Decided:** merge pull request #350 to main.
- **Not claimed:** independent review; behaviour in Firefox and WebKit.
- **Cost, stated:** with passkeys off, whoever can read `setup-code` or `cli.token` on this Mac can set up or sign in as the owner (`docs/threat-model.md`).

## Signature

| Field | Entry |
|---|---|
| Decision | Approved: merge pull request #350, which edits `services/api/src/auth.ts`, `spec/api.tsp` and `spec/generated/openapi/openapi.json` |
| Question | "The only thing left before I merge is your sign-off, since the PR touches owner-signed files. Reply with: Yes, merge PR #350, including its changes to `services/api/src/auth.ts`, `spec/api.tsp` and `spec/generated/openapi/openapi.json`." |
| Answer | "merge" |
| Given | 2026-12-08 14:44 EST, in the owner's chat session with the agent |
| Head when asked | abf3b727617bbbd4d621237502b32a0267fef447, CI green (12 checks passed) |
| Limit | Covers the pull request as it stood at that head. No trust-surface file has changed since; the only later commit fills in this table |
| Recorded by | The agent, from the owner's message. No signature or initials are typed for the owner |

Rollback: revert the merge. No migration; no stored data changes. A person set up without a passkey stays a valid member.

Monitoring after merge: pilot reports of anyone locked out of a press-mode step; a `no-passkey` refusal on an ordinary press.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 to FR-06 are met: with passkeys off, a first person is set up with a name and the setup code and can do the work with no passkey; with passkeys on, a passkey is still the first step; the stated cost is in the threat model; the suites listed in verification pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
