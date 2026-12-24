# Quick Risk: Team address and plain roles

## Selected mode

- **Mode:** Quick
- **Why this mode:** no trust surface, contract, kernel decision or authority check changes. The passkey relying party default changes only for installs that set `CONTROLROD_ORIGIN` without `CONTROLROD_RP_ID`, where passkeys could not work before; the roles form sends the existing signed `qualification.issue` command.

---

## Change

- Slug: team-address-and-roles
- PR / issue: draft PR from branch `claude/project-thread-iqxr2b`
- Owner: Ben Huffer (decision owner); built by Claude Code in the project thread "Add team sign-in and roles"
- Date: 2026-12-11
- Summary: the relying party id follows the served address by default; Policies gets a **Give a role** form with three plain roles (Contributor, Reviewer, Administrator) that fill a general-service qualification; a new guide, `docs/team.md`, covers serving a team from one machine over HTTPS, invitations, roles and the audit export.

## Scope

- Affected files/configs/docs: `services/api/src/host-guard.ts` and its test, `services/api/src/server.ts` (one line), `apps/web/src/features/admin/AdminSections.tsx`, `apps/web/src/pages/policies-admin.test.tsx`, `docs/team.md` (new), `docs/README.md`, `docs/status.md`, this record.
- Controlled items touched: none of the paths in `.github/CODEOWNERS`. Not touched: `services/api/src/auth.ts`, `services/api/src/admin.ts`, `services/api/src/authority.ts`, `spec/`, `kernel/`, `policies/`, `scripts/`.
- User-visible behavior changed? yes/no: yes (a new form on Policies, a new guide)
- Dependency/model/API/prompt/tool permission changed? yes/no: no
- Release or rollback posture changed? yes/no: no

## Quick-mode screen

| Question | Answer |
|---|---|
| Consequence if wrong | A preset grants more or less than its words say, or a team install registers passkeys under the wrong name. The control plane still checks every grant and decision as before. |
| Reversibility | Revert the PR; a role given by mistake is replaced or revoked with the existing signed commands, and the event chain records both. |
| Detectability | High: the form states exactly what it grants before signing, and tests pin the payload and the relying party default. |
| Exposure | Installs that use Policies, and installs that set `CONTROLROD_ORIGIN`. |
| Uncertainty | Low. The proxy steps in `docs/team.md` follow the proxy's own documentation and the app's existing host and origin checks. |
| Why Quick is enough | No authority rule, signature rule, contract or trust surface changes; the new form is a front for an existing signed command. |

## Required proof

- Command/check/eval to run: `npx vitest run src/host-guard.test.ts` (services/api); `npx vitest run src/pages/policies-admin.test.tsx` and `pnpm typecheck` (apps/web); `python -I .ng/tools/ng.py validate --strict-custody` on this record.
- Expected result: all pass; the role form signs exactly the preset's roles, authorities and grades, with no disciplines or licenses.
- Evidence link/location: `proof.md` and the PR's CI run.

## Critical-action self-check

- Exact target: the files in Scope.
- Expected result: `git diff origin/main --stat` lists no CODEOWNERS path.
- Stop condition: any edit to a CODEOWNERS path or to an authority or signing rule.

## Escalation check

Move up to Standard if the change edits `auth.ts`, an authority rule, the spec or a signing command. None of these is in this change.

## Required links

- Packet: `.nuclear/changes/team-address-and-roles/`
- Related PR/issue: the draft PR from branch `claude/project-thread-iqxr2b`
- Proof record: [proof.md](proof.md)
- Relevant source-map/crosswalk if invoked: not applicable

## Exit criteria

- The mode is justified as Quick.
- The required proof is named before or during the change.
- No trigger for Standard or Nuclear mode is hidden.

## Source-lineage note

Local engineering evidence using the repository workflow. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
