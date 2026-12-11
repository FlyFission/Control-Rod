# Quick Risk: Save the team address once

## Selected mode

- **Mode:** Quick
- **Why this mode:** one small helper and one command in the launcher; the app's sign-in, authority and signing rules are unchanged. It edits `scripts/` (a trust surface), so it carries the owner's recorded yes in [ship.md](ship.md) before merge.

---

## Change

- Slug: team-address-saved
- PR / issue: PR from branch `claude/project-thread-iqxr2b`, follow-up to #452
- Owner: Ben Huffer (decision owner); built by Claude Code in the project thread "Add team sign-in and roles"
- Date: 2026-12-11
- Summary: `controlrod team <https address>` saves the team address in Control Rod's folder (`team-address`). Every launch through `scripts/cr.mjs` (`start`, `restart`, the desktop app) applies it as `CONTROLROD_ORIGIN` and turns passkeys on, unless the environment already sets those. `controlrod team --off` clears it.

## Scope

- Affected files/configs/docs: `scripts/lib/team-address.mjs` (new), `scripts/cr.mjs` (apply at launch, `team` command), `scripts/test/team-address.test.mjs` (new), `docs/team.md`, this record.
- Controlled items touched: `scripts/` (CODEOWNERS). Not touched: `services/api/src/auth.ts`, authority rules, `spec/`, `kernel/`, `policies/`, `.github/`.
- User-visible behavior changed? yes/no: yes (a new command; the desktop app opens the team address once one is saved)
- Dependency/model/API/prompt/tool permission changed? yes/no: no
- Release or rollback posture changed? yes/no: no

## Quick-mode screen

| Question | Answer |
|---|---|
| Consequence if wrong | The app starts on the wrong address and refuses writes from the one people use, or passkeys stay off on a shared address. |
| Reversibility | `controlrod team --off`, or delete `team-address`; revert the PR. |
| Detectability | High: `controlrod team` and `controlrod status` print the address in use; a wrong one refuses every write at once. |
| Exposure | Only installs that save a team address. With none saved, every launch is unchanged. |
| Uncertainty | Low. Only HTTPS origins with no path or credentials are accepted; an invalid file is ignored. |
| Why Quick is enough | Opt-in, one file, no change to how the app checks sign-in or authority; it sets two settings that already existed. |

## Required proof

- Command/check/eval to run: `node --test scripts/test/team-address.test.mjs scripts/test/controlrod-cli.test.mjs`; the `team` command run by hand against a scratch `CONTROLROD_HOME`; `python -I .ng/tools/ng.py validate --strict-custody` on this record.
- Expected result: all pass; the command saves, shows, refuses `http://` and clears.
- Evidence link/location: [proof.md](proof.md) and the PR's CI run.

## Critical-action self-check

- Exact target: the files in Scope.
- Expected result: with no `team-address` file, `applyTeamAddress` changes nothing.
- Stop condition: any change to how the control plane checks origin, host, session or passkey.

## Escalation check

Move up to Standard if the address could be set from the browser, or if it changed anything for installs that never save one. Neither is in this change.

## Required links

- Packet: `.nuclear/changes/team-address-saved/`
- Related PR/issue: the PR from branch `claude/project-thread-iqxr2b`; #452
- Proof record: [proof.md](proof.md)
- Relevant source-map/crosswalk if invoked: not applicable

## Exit criteria

- The mode is justified as Quick.
- The required proof is named before or during the change.
- No trigger for Standard or Nuclear mode is hidden.

## Source-lineage note

Local engineering evidence using the repository workflow. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
