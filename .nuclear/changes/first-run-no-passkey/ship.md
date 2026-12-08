# Ship: first run needs no passkey while passkeys are off

Release decision: **pull request for owner review; no merge or release is authorized by this record.**

- **Proposed:** merge to main after the owner's sign-off below.
- **Not claimed:** independent review; CI green (no pull request yet); behaviour in Firefox and WebKit.
- **Cost, stated:** with passkeys off, whoever can read `setup-code` or `cli.token` on this Mac can set up or sign in as the owner (`docs/threat-model.md`).

## Signature

| Field | Entry |
|---|---|
| Decision | Pending: approve merging the pull request that carries this change, which edits `services/api/src/auth.ts` and `spec/` |
| Question | Not asked yet. It must name the pull request and each trust surface by path (`services/api/src/auth.ts`, `spec/api.tsp`, `spec/generated/openapi/openapi.json`) |
| Answer | Pending: only the owner's own words count |
| Head when asked | Pending |
| Limit | The owner's earlier yes (basis D2) was relayed by the coordinating agent and covers editing the two paths, not merging |
| Recorded by | Pending: the agent fills this in from the owner's message; no signature or initials are typed for the owner |

Rollback: revert the merge. No migration; no stored data changes. A person set up without a passkey stays a valid member.

Monitoring after merge: pilot reports of anyone locked out of a press-mode step; a `no-passkey` refusal on an ordinary press.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 to FR-06 are met: with passkeys off, a first person is set up with a name and the setup code and can do the work with no passkey; with passkeys on, a passkey is still the first step; the stated cost is in the threat model; the suites listed in verification pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
