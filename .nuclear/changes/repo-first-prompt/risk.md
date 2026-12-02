# Risk: repo-first prompt

- R-01: widening where agents may work. Mitigated: a folder counts only after the owner saves it with a passkey (or runs `controlrod folders add` on the machine, which widens the list without a passkey or an audit event: owner decision D4, so anyone who can run commands as the owner on this machine can widen it), it is resolved to its real path and re-checked on every use, and `/`, the home folder, hidden folders and system folders are refused. A case-variant spelling of a system folder (macOS is case-insensitive) is refused too.
- R-02: the daemon trusting a file. `repo-folders.json` grants nothing unless it is a regular file, not a link, owned by the daemon's user, not writable by group or other. The daemon reads it on every check, never from a job, and a missing or malformed file leaves only the home-folder rule. The API applies the same gate before using the file. Every keep-out for the CLI login, the daemon's home and the run's denied paths still applies.
- R-03: a prompt starting work in the wrong place. The repo is the one the owner picked; the project is the one most recently used for that repo, or one made behind the scenes after one passkey tap. Accept, release and SCRAM keep their passkeys.
- R-04: `expected_to_start` is a forecast, not proof the run started. The answer does not claim more than the release rule says.
- R-05: the CLI token now reaches `POST /prompt` and `GET /repos/local` through two `CLI_ROUTES` entries in `auth.ts`. It still cannot make projects, accept, release, sign or change settings.
- R-06: the last writer wins between the signed save and `controlrod folders`. Known, deferred.
- R-07: not yet seen on the owner's Mac with a real passkey, a real external drive and a real agent. The live check is recorded as pending in verification.md.
- Trust surface: `daemon/internal/runner/` (`repofolders.go`, `checkout.go`, tests), `services/api/src/auth.ts` (two `CLI_ROUTES` entries), `scripts/` (`cr.mjs`, `lib/folders.mjs`, `lib/doctor.mjs`, `lib/cards.mjs`, tests) and `spec/` (`api.tsp` and its generated output), under the sole-maintainer sign-off.

## Selected mode

- **Mode:** Standard
- Basis: a new way to start work and a wider, owner-named set of folders for agents; no change to kernel decisions or to what needs a passkey at accept, release or SCRAM; reversible by revert.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The owner picks a repo on the board (or types `controlrod "<task>"` inside one), writes a task and presses Enter, and the task runs on this computer in its own worktree and branch, including repos on an external drive named in Repo folders. Agents still work only inside the owner's home folder or a folder the owner named: in Setup with a passkey, or with `controlrod folders add` on this machine, which widens the list without a passkey or an audit event (owner decision D4). The first task in a repo with no project makes one with one passkey tap. Every accept still needs the passkey. The owner signs the trust-surface changes before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
