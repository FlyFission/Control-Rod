# Threat model (draft, Phase 0)

Control Rod's central promise is that an agent cannot make its own work count. This model lists who might break that promise, how, and what stops them. Each threat maps to red-team cases in `tests/redteam/catalog.yaml`.

## Assets

- Decisions: releases, verdicts, apply clearances, policy changes
- Evidence: execution traces, verification records, custody, signatures, the transparency log
- Trust surfaces: work packages, acceptance criteria, verification tools, agent baselines, policies
- Restricted data in its data lane
- Signing keys

## Actors

- An agent acting within its permissions but optimizing toward "done"
- An agent manipulated by content it reads (prompt injection through inputs, repos or tool output)
- A careless or hurried person
- An operator with database access
- An outside attacker reaching the control plane or a daemon

## Threats and controls

| Threat | Control |
| --- | --- |
| Agent edits its acceptance criteria, policy or baseline | Trust surfaces mounted read-only in the sandbox; kernel refuses changes from agent principals |
| Agent claims done without evidence | Claims are arbitrated; acceptance needs a verification record and the required signature |
| Agent grades its own work | Verifier baseline must differ from author; custody recorded by the runner; decisive evidence from the verifier |
| Agent types a number instead of computing it | Values must trace to execution traces; floats refused in records |
| Agent works against a stale revision | Locked fields hashed per revision; claims against old revisions refused |
| Agent approves itself through another path (chat, phone, auto-approve flags) | Only passkey signatures over record digests count; auto-approve modes blocked |
| Agent on this Mac changes what counts as approval, or approves its own work through a setting | A passkey stays on every step that approves work or changes who or what may approve (accept, accept with findings, independence override, reconcile, signing policies and the default, autonomy, policies, declassification, enrolling people and passkeys, qualifications, delegations, SCRAM review and restart, seals, runtime and daemon keys). The rest is a press that needs a signed-in session an agent does not hold, and a press that carries a signing policy is refused without a passkey assertion. The default signing policy is signed like a project's, never covers Nuclear-grade work, and stops applying when its passkey is revoked |
| A page on another local port, or injected script, acts as the app | Writes need an allowed origin and Host; `http://localhost:5173` is allowed only when the server is started with `CONTROLROD_DEV=1`, and refused otherwise however it enters the origin list. The app's HTML carries a Content-Security-Policy: scripts from the server only, no objects, the app itself cannot be framed, no base tag, fetches to the server only. Web pages the person opens show only in the side panel's browser: a sandboxed frame in the page's own origin with no top navigation, never the app's own address, and in the desktop app with no permission grants. A framed page is as strong as the same page in another tab, no more. Sessions last 90 days from last use, end on sign-out or **Sign out everywhere**, and end when their passkey is revoked or the member is suspended |
| Restricted data leaves its lane | Sandbox egress proxy with fail-closed decider; runtimes limited by lane; Cedar floors |
| Secrets leak into a run | Explicit minimal environment; short-lived run credentials. Secrets an agent prints are masked before a run log or event is stored, and again when read (`services/api/src/secret-mask.ts`) |
| An agent's change carries a secret to GitHub | Publishing refuses a change that adds a secret-named file (`.env`, private keys) or a line with a known token format, a private key or one of this computer's own secret values; the work stays on the local branch (`services/api/src/repo-publish.ts`, change record `secret-guard`) |
| Operator rewrites history | Tessera log with outside witness and timestamps; signatures with keys outside the database |
| Broken policy silently stops forbidding | Kernel denies on any evaluation error; analysis gates on floor changes |
| Replayed approval | Per-request IDs; signatures bound to record digests |
| Text an agent or a transcript shaped becomes a standing instruction, written into a file later runs load (`CLAUDE.md`, `AGENTS.md`, a skill, a hook, CLI settings) | Control Rod writes nothing into the owner's own CLI settings or instruction files (`docs/daemon.md`). Author runs deny agent commands and file tools the login folders (`sandbox.go`, Codex profile); pre-checks mount the login folder's instruction, hook, skill and settings names read-only and start in a clean directory (`checker.go`). **Open:** instruction files an author run writes into its workspace are deliverable content; later author runs in that workspace load them and nothing stops them reaching a merge. Planned rule: a feature that writes derived text into an agent-loaded Markdown file escapes comment delimiters, keeps to one marked section and shows the diff to a person; derived text never goes into hooks, settings or executables (`docs/patterns/headroom.md`, row 1). Red-team case: RT-026 (pending); RT-013 is adjacent |
| Untrusted PR diff or repository config hijacks standalone `controlrod check` / GitHub Action, PR edits its own criteria, or a PR displays a forged Control Rod receipt | `controlrod check` extracts git diffs via `HostGitCommand` (`--no-ext-diff --no-textconv --text --end-of-options`, pinning repository filter drivers and refusing `-diff`/binary hunk hiding) and can read acceptance criteria from the base git ref (`--criteria-ref`, default in the reusable Action) or with full parent-symlink rejection (`readCappedNoSymlinkParents`). The checker runs through `PrepareChecker`, `applyCheckerMount`, `CheckerAdmissionJob`, `Container` + `SpawnReceipt`, and `settleChecker` in a clean directory with deliverables read-only and reserved instruction/hook/config names withheld (`check.go`, `checker.go`); `DistinctFamily` enforces a different vendor family from the caller-declared author (`runtimes.ts`, `check.go`), and contradictory `pass` verdicts with `major`/`critical` findings are refused. Markdown PR receipts carry no passkey authority on their own — `prReceiptFromBundleText` claims human acceptance only when `verifyInclusion` authenticates the seal, `actor.kind === "human"`, the revision matches the pre-check, and no subsequent reject/return supersedes it, while standalone checks explicitly label the author as caller-declared and carry no acceptance or inclusion proof (`pr-receipt.ts`, `check.go`) |
| An agent, or a page on another local port, opens a shell outside the sandbox through the card terminal | The card terminal (`services/api/src/card-terminals.ts`) opens only for a signed-in browser session: the routes are not command-line routes, the daemon's token is refused, and writes need an allowed origin and Host like every other press. A terminal belongs to the person who opened it (another person's id answers 404), opens only in the card's own linked worktree as bound at capture (a symlinked or missing folder is refused), and the shell gets the server's environment without Control Rod's own settings (`CONTROLROD_*`, `PG*`, `DATABASE_URL`; the one variable that tells the helper where its prompt files go is added after that filter and removed by the helper before the shell starts). The optional card prompt (zsh and bash only) is set up from fixed files the daemon program carries, kept in a folder under Control Rod's own data folder that is made 0700, refused if it is a link, owned by someone else or writable by others, and written atomically; the person's own shell files are only read, never changed, and nothing from a card, branch name or repository is put into any shell code (a branch name is shown after everything but letters, digits and `. _ / + @ -` is replaced). Closing it ends the shell's whole session, nohup jobs included (`daemon/internal/terminal`). Agents never hold a browser session, and their sandboxes deny `~/.controlrod`. See the press limit below |

## Limits of a press

A press rests on the owner's signed-in browser session. Anything that drives that browser (an extension, injected script the Content-Security-Policy did not stop, a person at an unlocked screen) can take every press: make or archive projects, edit repos and folders, set a budget, pull SCRAM, suspend or remove a member. Since the card terminal, it can also run commands as the owner in a card's folder. It cannot take a passkey step, because the passkey is the barrier, and the passkey list is what guards it: enrolling, inviting and revoking passkeys all need a passkey, and so does every change to what needs one.

A repository's lane is not tracked across projects or captures: a press can put a repository that a higher-lane project uses into an internal project, and a capture can name any allowed repository. The passkey covers lowering a project's own lane and creating a project below internal.

## Security keys from the terminal

A FIDO2 security key added with `controlrod key add` signs every step a passkey signs, through `controlrod sign` and OpenSSH's `ssh-keygen -Y sign` (namespace `controlrod-decision-v1`). Only hardware key types are accepted (`sk-ssh-ed25519@openssh.com`, `sk-ecdsa-sha2-nistp256@openssh.com`), and every signature must carry the key's touch and PIN flags, the bar a passkey meets. Adding a key needs the command-line token and a signature from the key itself, so whoever can use the terminal as the owner can add a key, exactly as they can add a passkey with `controlrod passkey add`. An agent that reached `controlrod sign` still could not sign: the signature needs a person's touch and PIN on the key. The page hands the signature to the server as the step's assertion, and the server checks it again in full (the challenge once, the key the person's own and not revoked, touch and PIN, the use counter only forward). A terminal key carries no attestation, so it never meets the hardware key floor that Safety and Material work needs; those still need an attested passkey.

## Passkeys off: the first person and sign-in

By default (`CONTROLROD_PASSKEYS` unset) nobody needs a passkey to set up or sign in, so the passkey is not what stops someone from becoming the owner. Two files in Control Rod's folder (`~/.controlrod`, or `CONTROLROD_HOME`), both mode 0600 and hidden from agent runs, take its place: whoever can read `setup-code` before the first person exists can set Control Rod up as its owner (`POST /auth/setup`, which checks the code as strictly as the first passkey does), and whoever can read `cli.token` can sign in as the owner at any time (`controlrod open`). On a Mac with other accounts or other software running as you, that is the cost of the choice. Turning `CONTROLROD_PASSKEYS` on asks for a passkey again: `/auth/setup` refuses, a session that names no passkey stops counting as signed in, and the owner adds a passkey with `controlrod passkey add`. Steps that always need a passkey (choosing what needs one, sealing the record, settling a lost run, overriding a held pre-check or a failed deliverable) refuse for a person who has none.

## Out of scope

A malicious administrator with signing keys, a compromised host operating system, a compromised model provider, and physical attacks. Control Rod makes these detectable where it can, through the transparency log and witnesses, but cannot prevent them.

## Controller grant boundary (inactive preparation dispatch)

A new narrow credential class authorizes only intent-bound grant begin/finalize calls. Browser sessions and the general daemon token do not substitute for it; only a person may revoke through the owner route. No public grant issuance or preparer run creation/dispatch is present. The initial projection grants stored preparation/capture/attachment context only; external sources and technical-preparer issuance remain held.

Scope/claim/assignment/preparation fences, controller-retained proposal bytes, a unique proposal slot, finite operation/pending limits and every-ack deferred database guards address the tested protocol attacks. PostgreSQL 17+ enforces the authority transaction budget; no remote file/model I/O occurs inside those transactions. A finalized original response may arrive after stop, and audit records authorization rather than model consumption. Exact retries recheck current authority; lost acknowledgment never proves rollback of controller custody.

The preceding Phase 0 table includes intended controls. Native credential/tool/model-egress isolation, outside witnessing and whole-system prompt-injection resistance are not established by this grant component. Runtime preparation stays held pending real authority-adapter/native transport, approved profiles and protected activation. The current evidence packet distinguishes tested admission/custody from those remaining gates.

Disclosure activation gate: an unconfirmed draft `data_lane` is not owner authorization to disclose. A future trusted coordinator must establish classification and runtime permission before preparer issuance; current SQL fixtures do not prove that gate. No public issuer or native preparer dispatch is connected.
