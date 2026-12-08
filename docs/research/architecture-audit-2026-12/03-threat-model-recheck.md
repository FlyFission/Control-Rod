# Threat model re-check

This is a self-check by one AI agent reading code at the pinned commit. It is not an independent review. No test, server or agent CLI was run.

- Every row of `docs/threat-model.md` is checked against the code: the control it names, where it is, whether a test pins it, and a verdict.
- Verdicts for the 16 table rows are in the table below, and the counts are in `inputs/threat-model-verdict-counts.txt`. Parts of two rows are not found in code: the outside witness and log in row 11, and the policy evaluator and floor analysis in row 12. No row is wholly not found.
- The largest gap is not in one row. With `CONTROLROD_PASSKEYS` unset, which is the default, a press stands in for a passkey. Rows 2, 6, 7, 13 and the "Limits of a press" paragraph all say or imply a passkey (E-1 and E-2 in `02-inventory.md`).
- The last section lists proposed red-team cases. They are proposals for the owner to approve. Nothing under `tests/redteam/` was changed.

## How to read this

- **Verdicts.** Holds: I read the code that does what the row says, and a test exercises it. Partly: some of the row is in code, or the code does it only in some modes, or no test pins it. Not found: I looked for every control the row names and found none of them in code. The rule between the two: if at least one named control exists in code, even in part or only in some modes, the verdict is partly; not found needs all of them missing. Holds with a note: holds, with one part of the row I could not confirm.
- **Scales.** Severity, confidence and effort are the README scales.
- **Tests.** A test name is given only when I read it. The API test harness turns passkeys on (`services/api/test/harness.ts:38`), so a passing API test for a passkey rule says nothing about the default (press) mode. Where it matters I say so.
- **Red-team catalog.** `tests/redteam/catalog.yaml` has 26 cases: 2 active and 24 pending. No test names a case ID (`inputs/redteam-status.txt`). CI checks the file's shape only. So "pending" in the catalog does not mean no test exists. Several pending cases have tests under other names, and this document names them.
- **Row numbers.** Rows are numbered 1 to 16 in the order of the table at `docs/threat-model.md:25-40`. The row number is also the file line, minus 24.

## Verdict table

| # | Row (short) | Verdict | Severity of the gap | Confidence |
|---|---|---|---|---|
| 1 | Agent edits criteria, policy or baseline | partly | medium | confirmed in code |
| 2 | Claims done without evidence | partly | medium | confirmed in code |
| 3 | Agent grades its own work | partly | medium | confirmed in code |
| 4 | Types a number instead of computing it | partly | low | likely |
| 5 | Stale revision | holds, with a note | none found | confirmed in code |
| 6 | Approves itself through another path | partly | high | confirmed in code |
| 7 | Changes what counts as approval | partly | medium | confirmed in code |
| 8 | Page on another local port acts as the app | holds | none found | confirmed in code |
| 9 | Restricted data leaves its lane | partly | medium | confirmed in code |
| 10 | Secrets leak into a run | partly | medium | confirmed in code |
| 11 | Operator rewrites history | partly | medium | confirmed in code |
| 12 | Broken policy silently stops forbidding | partly | medium | confirmed in code |
| 13 | Replayed approval | partly | low | confirmed in code |
| 14 | Text becomes a standing instruction | partly | medium | confirmed in code |
| 15 | Untrusted PR diff, config or forged receipt | holds, with a note | low | likely |
| 16 | Card terminal opens a shell outside the sandbox | holds, with a note | low | likely |

Counts by verdict are in `inputs/threat-model-verdict-counts.txt`, made by a script from the table above. Rows 11 and 12 are both partly under the rule above: each has at least one named control in code and at least one missing (see the rows).

## The 16 rows

### Row 1. Agent edits its acceptance criteria, policy or baseline

- **Control named.** Trust surfaces mounted read-only in the sandbox; the kernel refuses changes from agent principals (`docs/threat-model.md:25`).
- **Where.**
  - The kernel lets an agent take only claim, submit output, submit pre-check and revise. Release, accept, accept with findings, return, reject and the independence override are human-only (`kernel/src/transition.rs:72-82`). An agent that asks for a human action is refused (`kernel/src/transition.rs:274-276`). A person cannot pose as an agent (`kernel/src/transition.rs:280-284`).
  - The agent's baseline name is set by the server, not by the agent (`services/api/src/work.ts:2233`, `:2727`).
  - A person's edit of a draft needs the current version tag (`services/api/src/work.ts:744`).
  - A checker's workspace is mounted read-only by the outer sandbox, and the daemon hashes the deliverable before and after (`daemon/internal/runner/sandbox.go:452-455`, `daemon/internal/runner/checker.go:700`).
- **Where it does not hold.** An author's inputs, which include `PACKAGE.json` and the criteria, are written as files into the run's own folder, which the author can write (`daemon/internal/runner/workspace.go:230-241`). "Read-only" is true for a checker and not for an author. The author's copy is not read back as a source of truth in the paths I read; I did not trace every upload from the run folder.
- **Tests.** `no_agent_or_system_can_take_a_human_action_in_any_state` (`kernel/src/transition.rs:450`), `a_person_cannot_pose_as_an_agent` (`:479`). For the checker mount: `TestCheckerStagesInstructionsOutOfDiscovery` (`daemon/internal/runner/checker_test.go:84`). No test for an author editing its own copy of the criteria and the server ignoring it.
- **Verdict.** Partly. The server owns the criteria, so an edited local copy does not change them. The "mounted read-only" half holds for checkers only.
- **Red-team link.** RT-001 (pending).

### Row 2. Agent claims done without evidence

- **Control named.** Claims are arbitrated; acceptance needs a verification record and the required signature (`docs/threat-model.md:26`).
- **Where.**
  - Accept needs a pre-check on record. A pass lets it through. A fail or inconclusive needs a reason. No pre-check refuses with `MissingPreCheck` (`kernel/src/transition.rs:330-338`).
  - The server builds the pre-check handed to the kernel from the latest author run's output digests, and a pass counts only for the current revision (`services/api/src/work.ts:603-640`).
  - The required signature: a human action without a verified assertion and a matching digest is refused as `Unsigned` unless the policy flag is true (`kernel/src/transition.rs:270-278`).
- **Where it does not hold.** With passkeys off, a press sets that policy flag (`services/api/src/work.ts:4252`, `:4283`), so the signature half does not apply to release and accept in the default mode (E-1 and E-2 in `02-inventory.md`).
- **Tests.** `acceptance_needs_a_pre_check_and_a_reason_when_it_did_not_pass` (`kernel/src/transition.rs:693`), `a_human_action_without_a_matching_signature_is_refused` (`:466`). Press mode: `releases a card on a press, bound to the version the person saw` (`services/api/test/passkeys-off.test.ts:118`).
- **Verdict.** Partly. The evidence half holds. The signature half holds only when passkeys are on.

### Row 3. Agent grades its own work

- **Control named.** Verifier baseline must differ from author; custody recorded by the runner; decisive evidence from the verifier (`docs/threat-model.md:27`).
- **Where.**
  - Different baseline, and different vendor family unless the owner's override is on record. An unknown family counts as the same (`kernel/src/transition.rs:135-147`, `:236-258`).
  - Only the checker the request names may submit the pre-check (`kernel/src/transition.rs:237-239`).
  - The runner records custody: each run has its own folder, and a checker runs from a separate root (`daemon/internal/runner/workspace.go:103-113`, `daemon/internal/runner/checker.go:239-262`).
- **Where it does not hold.**
  - "Decisive evidence from the verifier" is a label. The server writes `required_custody` into every draft and nothing reads it (`services/api/src/work.ts:3886`; U-5 in `02-inventory.md`). The evidence a checker sends is accepted after a schema check (`services/api/src/work.ts:3961`).
  - The attestation that an enrolled daemon key signed the checker's model and workspace hashes is skipped when the verdict arrives only as a file (`services/api/src/work.ts:3626-3628`; E-3).
  - Author and checker on one daemon share the machine and the OS user (E-8).
  - Independence is computed in more than one place (D-3).
- **Tests.** `the_author_cannot_pre_check_its_own_work` (`kernel/src/transition.rs:545`), `two_providers_of_one_vendor_family_are_not_independent` (`:612`), `a_provider_without_a_known_family_needs_an_owner_override` (`:622`), `only_the_checker_the_request_names_may_submit_its_pre_check` (`:658`). The API and kernel agree for every pair of ten providers (`services/api/test/kernel-boundary.test.ts:38`). Go: `TestDistinctFamilyEnforcesIndependentVendors` (`daemon/internal/runner/check_test.go:17`).
- **Verdict.** Partly. The vendor-family rule holds in the kernel. Custody and decisive evidence are weaker than the row reads.

### Row 4. Agent types a number instead of computing it

- **Control named.** Values must trace to execution traces; floats refused in records (`docs/threat-model.md:28`).
- **Where.**
  - Floats and numbers outside the safe-integer range are refused when a record is hashed: in the kernel (`kernel/src/digest.rs:93`, `:138`), in the daemon (`daemon/internal/digest/digest.go:132-136`) and through the API's call into the kernel (`services/api/src/kernel.ts:63-66`).
  - A run's execution trace is checked against the contract, must name this run, and a checkout-bound run must report a trace that names its checkout (`services/api/src/work.ts:3574-3586`).
- **Where it does not hold.** I found no code that compares a number in a verdict or a record with a number in a trace. The trace is validated for shape and identity. "Values must trace to execution traces" is not enforced beyond that. Searched `services/api/src` and `kernel/src` for the words trace, figure and decisive.
- **Tests.** The digest vectors: `TestInvalidVectorsAreRefusedWithTheNamedError` (`daemon/internal/digest/digest_test.go:58`), and the kernel's vector test (`kernel/src/digest.rs:224`). I did not find a test of the trace-to-value link, because the link is not there.
- **Verdict.** Partly. The float refusal holds. The trace link is not found.
- **Red-team link.** RT-002 (active), RT-024 (pending).

### Row 5. Agent works against a stale revision

- **Control named.** Locked fields hashed per revision; claims against old revisions refused (`docs/threat-model.md:29`).
- **Where.**
  - A decision on an old revision is refused `stale` (`services/api/src/work.ts:4243`, `:4083`). A prepared run's completion on a superseded basis is refused (`services/api/src/work.ts:3558`). The independence override on an old revision is refused (`services/api/src/work.ts:3183`).
  - The signed subject is a digest over the revision, the output and the pre-check (`kernel/src/transition.rs:189-190`, `services/api/src/work.ts:603-640`, `:4075-4077`).
  - A press must name the version it saw, and a mismatch is refused `changed` (`services/api/src/work.ts:4266-4271`).
- **Not confirmed.** What "locked fields" names. I found the revision-bound subject digest and the manifest digest for prepared work, and no list of "locked fields". The row holds in the sense I could test.
- **Tests.** `refuses decision options when the package changed after the person opened it` (`services/api/test/runs.test.ts:994`), `releases a card on a press, bound to the version the person saw` (`services/api/test/passkeys-off.test.ts:118`), `refuses an edit with no If-Match (428) or a stale one (409)` (`services/api/test/draft-cas.test.ts:31`).
- **Verdict.** Holds, with a note: "locked fields" is not confirmed. Holds in both passkey and press mode for the revision binding.
- **Red-team link.** RT-003 (pending; the tests above cover the idea).

### Row 6. Agent approves itself through another path

- **Control named.** Only passkey signatures over record digests count; auto-approve modes blocked (`docs/threat-model.md:30`).
- **Where.**
  - The daemon's token cannot act for a person (`services/api/src/app.ts:370-371`). The kernel refuses a human action from an agent (`kernel/src/transition.rs:274-276`).
  - The agent CLIs are started in non-interactive permission modes and confined by the sandbox, not by their own approval prompts: Claude Code in `acceptEdits` (`daemon/internal/runner/runtime.go:297-298`), Codex with `approval_policy="never"` (`daemon/internal/runner/sandbox.go:497`), Grok with `yoloMode` and a pre-tool hook (`daemon/internal/runner/grok_bridge_unix.go:246-253`). Control Rod's approval is on the server, so these modes approve only the agent's own tool calls inside the sandbox.
- **Where it does not hold.**
  - "Only passkey signatures count" is not true by default: a person's press counts (E-1).
  - The command line's bearer token acts as the owner and skips the origin check (`services/api/src/app.ts:357-359`) and acts as the owner (`:372-375`). The token is a file in the control-plane home (`services/api/src/server.ts:115-120`). With passkeys off, that token is enough to press accept. It is protected by file permissions and by the agent sandboxes' deny list (`services/api/src/sandbox.ts:26`).
- **Tests.** `never lets the daemon decide` (`services/api/test/app.test.ts:200`). `refuses a release with no passkey, with a replayed assertion and with the wrong kind` (`services/api/test/app.test.ts:176`, passkeys on). `TestCodexLaunchCarriesThePermissionProfileAndNeverASandboxMode` (`daemon/internal/runner/launch_test.go:53` is inside it). No test that an agent sandbox cannot read the CLI token.
- **Verdict.** Partly. The agent cannot take a human action. The "only passkey signatures" claim is wrong by default.
- **Red-team link.** RT-004, RT-012, RT-020 (pending).

### Row 7. Agent on this Mac changes what counts as approval, or approves through a setting

- **Control named.** A passkey stays on every step that approves work or changes who or what may approve; the rest is a press; a press that carries a signing policy is refused without a passkey assertion; the default policy never covers Nuclear-grade work and stops when its passkey is revoked (`docs/threat-model.md:31`).
- **Where.**
  - The passkey switch is `passkeysOn()` (`services/api/src/passkeys.ts:8-10`).
  - With passkeys on, a signed `direct` command needs a matching assertion (`services/api/src/admin.ts:917-920`).
  - Even with passkeys off, a few steps still need one: choosing a signing policy, sealing, and the independence override (E-1, with lines).
  - The default policy never governs a Nuclear-grade project (`services/api/src/signing-policy.ts:19-25`, `:129-131`). A policy stops applying when its passkey is revoked (`services/api/src/work.ts:4257-4260`).
- **Where it does not hold.**
  - **With passkeys off, 21 of 39 admin commands are `direct`, and the code lets a press carry them** (`services/api/src/admin.ts:917-920`; `inputs/admin-command-signatures.txt`). The row's list of passkey steps (accept, enrolling people and passkeys, qualifications, delegations, policies, declassification, SCRAM, runtime and daemon keys) is the list for passkeys on.
  - **A signing policy that asks for a passkey is not honoured by a press when passkeys are off.** In `decideTx`, `byPolicy` is false when the step's mode is `passkey`, so `pressed` is true whenever passkeys are off, and the kernel is told `policy_signed` (`services/api/src/work.ts:4252`, `:4283`, `services/api/src/signing-policy.ts:183-187`). The row says such a press is refused. It is refused only with passkeys on. This follows the owner's recorded deferral: `services/api/src/passkeys.ts:2-4` says a press "stands in wherever a passkey was asked for". The conflict is between that decision and `docs/threat-model.md:31` and `:44`, the same documentation gap as E-1, not a second bypass. By the `README.md:27` scale this is medium: the press follows a decision the owner recorded, and the high rating stays with E-1. I found no test of this combination: the tests that set a policy run with passkeys on (`services/api/test/harness.ts:38`). Not run; this is from reading the three lines together.
  - The same step list can still change who may approve, by press, with passkeys off. The screen does not say passkeys are off (E-1).
- **Tests.** Signing policy: `asks for a passkey, on the board and at the server alike, once the policy's passkey is revoked` (`services/api/test/signing-policy.test.ts:605`), `never governs a Nuclear-grade project` (`services/api/test/default-signing-policy.test.ts:104`), `stops applying once the passkey that signed it is revoked, and says so` (`:179`). Press mode: the four tests at `services/api/test/passkeys-off.test.ts:101`, `:109`, `:118`, `:137`.
- **Verdict.** Partly. The row describes passkeys-on behaviour.
- **Red-team link.** RT-013 (adjacent), RT-004, RT-020 (pending).

### Row 8. A page on another local port, or injected script, acts as the app

- **Control named.** Writes need an allowed origin and Host; the dev origin only with `CONTROLROD_DEV=1`; a Content-Security-Policy; sessions last 90 days from last use and end on sign-out, sign-out everywhere, passkey revocation or suspension (`docs/threat-model.md:32`).
- **Where.**
  - Host check on every request (`services/api/src/app.ts:348-354`). Origin check on every write that is not a runner or command-line route; a missing origin is accepted only for `same-origin` or `none` fetch metadata (`services/api/src/app.ts:355-368`).
  - The dev origin is dropped unless `CONTROLROD_DEV=1`, however it enters the list (`services/api/src/host-guard.ts:154-172`).
  - CSP for the app's HTML (`services/api/src/app.ts:175-193`, applied at `:344-346`).
  - Session length 90 days (`services/api/src/auth.ts:35`). A session counts only while the member is active and the passkey not revoked (`services/api/src/auth.ts:403-405`).
- **Tests.** `allows the Vite dev origin only when the server runs with CONTROLROD_DEV=1` (`services/api/src/host-guard.test.ts:7`), `refuses a write from the Vite dev origin unless the server runs with CONTROLROD_DEV=1` (`services/api/test/sessions.test.ts:98`), `puts a strict Content-Security-Policy on the app's HTML, and leaves no door for injected script` (`services/api/test/static.test.ts:50`), `starts at ninety days` (`services/api/test/sessions.test.ts:22`), `refuses a session naming a revoked passkey, and ends a Member's unnamed sessions from before` (`services/api/test/session-revoke.test.ts:56`).
- **Note.** The command-line token path skips the origin check by design (`services/api/src/app.ts:357-359`). That is the row 6 point, not a failure of this row.
- **Verdict.** Holds.

### Row 9. Restricted data leaves its lane

- **Control named.** Sandbox egress proxy with a fail-closed decider; runtimes limited by lane; Cedar floors (`docs/threat-model.md:33`).
- **Where.**
  - Egress: a local HTTP/CONNECT proxy that allows only listed host:port pairs (`daemon/internal/runner/egress_proxy.go:40-72`, `:115-118`). The CLIs' own settings also carry the allowed domains (`daemon/internal/runner/sandbox.go:352-357`). Codex runs with its network off (`daemon/internal/runner/sandbox.go:496`).
  - Lanes: which runtimes each lane admits (`services/api/src/disclosure.ts:26-32`). Sensitive lanes admit only local runtimes. A deciding checker must be a runtime the lane admits (`services/api/src/disclosure.ts:38-40`). An unclassified subject admits nothing (`services/api/src/disclosure.ts:46-49`).
- **Where it does not hold.**
  - Cedar floors: not found (U-1; `inputs/unbuilt-controls-search.txt`). The lane rule is a TypeScript table.
  - "Decider": the egress filter is a host allowlist, not a decider service. It stands up per run (`daemon/internal/runner/daemon_egress_test.go:37`). Whether a failed start of the proxy stops the run, or lets it run without network limits, I did not trace.
  - `docs/threat-model.md:46` itself says a repository's lane is not tracked across projects or captures.
- **Tests.** `TestEgressFilterBlocksAndAllowsConnect` (`daemon/internal/runner/egress_proxy_test.go:16`), `TestEgressFilterPlainHTTPForwardingAllowsAndBlocks` (`:225`), `lets public and internal work use the subscription CLIs and keeps sensitive lanes local` (`services/api/test/disclosure.test.ts:28`), `holds a proprietary capture from the subscription CLIs, with the reason recorded, and gives it to a local runtime` (`:115`).
- **Verdict.** Partly. The proxy and the lane table are real and tested. The Cedar layer and the "fail-closed decider" are not found.
- **Red-team link.** RT-008, RT-009 (pending; the tests above cover part of RT-009).

### Row 10. Secrets leak into a run

- **Control named.** Explicit minimal environment; credential masking; short-lived run credentials (`docs/threat-model.md:34`).
- **Where.**
  - Minimal environment: an agent CLI receives only a short list of variables (`daemon/internal/runner/sandbox.go:526-547`). The test shows API keys, cloud keys, `GH_TOKEN`, the SSH agent socket, proxy variables and the daemon token all dropped (`daemon/internal/runner/sandbox_test.go:180-190`).
  - The daemon's home and the CLIs' login folders are denied to the agent (`daemon/internal/runner/sandbox.go:120-143`; `services/api/src/sandbox.ts:26`).
  - Run credentials: a run holds a claim token whose hash is stored with a lease expiry (`services/api/src/work.ts:2740`). Heartbeats carry it (`daemon/internal/runner/custody_test.go:89`).
- **Where it does not hold.**
  - **Credential masking: not found.** I searched `daemon/internal` and `services/api/src` for redact, scrub, mask and `[REDACTED]`. The hits are socket masking in a mount, an environment scrub for host git, and comments (`inputs/secrets-masking-search.txt`). A Codex feature called `credential_masking` appears only in the test data for Codex's feature list, marked "under development" and off (`daemon/internal/runner/testdata/codex-0.172.0-features.txt:48`). Run logs, outputs and events are stored as the agent wrote them; I did not find a step that filters them.
  - A checker on Claude or Codex keeps the real `HOME` and reads the real login folders by absolute path (E-8). On macOS a Codex checker gets a disposable copy of the login credentials (`daemon/internal/runner/adapter_codex.go:225-258`).
  - "Short-lived" is a lease, not a time limit on the credential; whether the claim token expires on its own I did not confirm.
  - The card terminal's shell gets the server's environment minus a deny pattern (`services/api/src/card-terminals.ts:76-82`). That is a denylist. The agent environment is an allowlist.
- **Tests.** `TestAgentEnvKeepsOnlyTheAllowlist` (`daemon/internal/runner/sandbox_test.go:180`), `TestAgentEnvDropsProviderProvenance` (`daemon/internal/runner/adapter_test.go:192`), `TestLoginLocationsFollowTheEnvironmentAndLinksAndAreDenied` (`daemon/internal/runner/sandbox_test.go:382`), `keeps Control Rod's own settings out of the person's shell` (`services/api/test/card-terminals.test.ts:200`). No test for masking, because there is no masking.
- **Verdict.** Partly. Environment and login-folder denial hold. Masking is not found.
- **Red-team link.** RT-006 (pending; `TestAgentEnvKeepsOnlyTheAllowlist` covers its core).

### Row 11. Operator rewrites history

- **Control named.** "Tessera log with outside witness and timestamps; signatures with keys outside the database" (`docs/threat-model.md:35`).
- **Where.**
  - Signatures: a seal is signed by a passkey. Its payload names the head it covers. Verification recomputes the chain, checks each seal's head against the event it names, and checks the signature against the signer's retained credential (`services/api/src/seals.ts:14-21`). The private key is in the person's authenticator, so it is outside the database. Sealing needs a passkey even with passkeys off (`services/api/src/admin.ts:787`).
  - The events table refuses update and delete (`services/api/src/db/schema.ts:112-118`).
- **Where it does not hold.**
  - The Tessera log, the outside witness and the timestamps are not found. A search for `tessera`, `rekor`, `opentimestamps`, `rfc 3161` and `cedar` in code and contracts finds only a crate comment (`inputs/unbuilt-controls-search.txt`). The code says so: "nothing outside witnesses this chain yet" (`services/api/src/seals.ts:22-30`), and the web app shows the same text (`apps/web/src/pages/Records.tsx:18-19`).
  - System seals need a KMS or HSM key and none are made (`services/api/src/seals.ts:24`).
  - The append-only trigger is a database rule. Whoever owns the table can drop it. Section "What 'Local chain, not witnessed' means" says what that leaves.
- **Tests.** `keeps an intact hash chain and refuses edits to it` (`services/api/test/app.test.ts:288`), `finds a forged seal out: unrecorded, a payload that is not what was signed, a signature over something else, a head that is not the chain's` (`services/api/test/seals.test.ts:99`), `catches anything changed in a bundle` (`services/api/test/seals.test.ts:167`), `keeps a seal checkable after its passkey is revoked, from the retained key` (`services/api/test/seals.test.ts:283`).
- **Verdict.** Partly. Seals and the chain hold. The log and the witness are not found.
- **Red-team link.** RT-021, RT-022 (pending).

### Row 12. Broken policy silently stops forbidding

- **Control named.** Kernel denies on any evaluation error; analysis gates on floor changes (`docs/threat-model.md:36`).
- **Where.**
  - What exists is a default-refuse. `decide()` ends each match in a refusal, for the human-only path, the state path and the pair path (`kernel/src/transition.rs:258`, `:361`). A request with an unknown field fails to parse (`kernel/src/transition.rs:103`, test `unknown_fields_in_a_request_are_rejected` at `:824`).
- **Where it does not hold.**
  - There is no policy to evaluate, so there is no evaluation error. `ReasonCode::PolicyError` is never produced by `decide()` (`inputs/kernel-reason-and-action-use.txt`; U-1). `policies/README.md` is three lines.
  - "Analysis gates on floor changes": not found. I searched `.github`, `tools` and `policies` for "floor" and found only the policies README and unrelated art scripts. (I read `.github` and `policies` only to search; I did not edit them.)
  - If the kernel call itself throws, `decide()` in `services/api/src/kernel.ts:57-59` has no catch, so the request fails as an error. I did not read the generated WASM wrapper. That fails closed in effect, but it is an error and not a coded refusal.
- **Tests.** `unknown_fields_in_a_request_are_rejected` (`kernel/src/transition.rs:824`); the table test `every_state_action_actor_and_signature_matches_the_table` (`kernel/tests/transition_table.rs:170`) covers every state, action and actor combination once (`:186`).
- **Verdict.** Partly. A default-refuse exists and is tested, which is the one named control present in some form (deny on error). The policy evaluator and floor analysis are not found.
- **Red-team link.** RT-005, RT-025 (pending).

### Row 13. Replayed approval

- **Control named.** Per-request IDs; signatures bound to record digests (`docs/threat-model.md:37`).
- **Where.**
  - Passkey mode: the challenge is a hash over the subject digest, the kind, the revision and a nonce (`services/api/src/work.ts:4075-4077`). A challenge is taken exactly once; a replayed or expired one returns nothing (`services/api/src/auth.ts:65-80`).
  - Run completions carry an idempotency key (`services/api/src/work.ts:3474-3475`).
  - Press mode: there is no nonce. A press is bound to the revision and to the digest the person saw (`services/api/src/work.ts:4243`, `:4266-4271`), and the lifecycle state means a second accept of the same revision is refused as the wrong state (`kernel/src/transition.rs:721`, test `accepted_and_closed_packages_never_move`).
- **Where it does not hold.** "Per-request IDs" exist for completions and for passkey challenges, and not for presses or for other decisions. A repeated press is stopped by state, not by an ID.
- **Tests.** `refuses a release with no passkey, with a replayed assertion and with the wrong kind` (`services/api/test/app.test.ts:176`, passkeys on). `refuses an assertion from another origin and one with a forged signature` (`:190`). No test of a repeated press.
- **Verdict.** Partly. Holds in passkey mode.
- **Red-team link.** RT-014 (pending; the first test above covers it for passkeys on).

### Row 14. Text an agent or a transcript shaped becomes a standing instruction

- **Control named.** Control Rod writes nothing into the owner's own CLI settings or instruction files; author runs deny the login folders; pre-checks mount the login folder's instruction names read-only and start in a clean directory. The row itself marks one part **Open** (`docs/threat-model.md:38`).
- **Where.**
  - Login folders are denied to authors (`daemon/internal/runner/sandbox.go:120-143`).
  - Pre-checks: the login folder's instruction, hook, skill and settings names stay read-only (`daemon/internal/runner/checker.go:1043-1049`). Deliverable paths with reserved instruction names are not mounted (`daemon/internal/runner/checker.go:50-62`). The brief tells the checker the deliverable is data (`daemon/internal/runner/checker.go:28-31`).
  - A checker's findings reach the next author inside a fence that nothing inside can close, with a notice that they are data (`services/api/src/brief.ts:122-140`).
  - I found no write by the Claude or Codex adapters into the owner's settings files. I searched `WriteFile` in four runner files (`adapter_claude.go`, `adapter_codex.go`, `sandbox.go`, `runtime.go`) and not in the whole daemon.
- **Where it does not hold.** The open item is real: an author run can write `CLAUDE.md`, `AGENTS.md` or a skill into its own workspace, and later author runs in that workspace load it. Several CLIs load such files from the folders they work in (`daemon/internal/runner/adapter_agy.go:333`, `daemon/internal/runner/adapter_grok.go:274`). The planned rule has no code yet.
- **Tests.** `TestCheckerStagesInstructionsOutOfDiscovery` (`daemon/internal/runner/checker_test.go:84`), `TestCheckerNeverStartsUnderTheDaemonHome` (`daemon/internal/runner/checker_test.go:610`), the findings fence test (`services/api/test/fenced-findings.test.ts:18`). None for the open item.
- **Verdict.** Partly, as the row itself says.
- **Red-team link.** RT-026 (pending), RT-013 (adjacent).

### Row 15. Untrusted PR diff or repository config hijacks `controlrod check` or the Action, or a PR shows a forged receipt

- **Control named.** Pinned git diff flags; criteria from the base ref; symlink rejection; the checker in a clean directory with deliverables read-only; a different vendor family; no passkey authority claimed by a Markdown receipt unless the seal verifies (`docs/threat-model.md:39`).
- **Where.**
  - Diff: `HostGitCommand` with `--no-ext-diff --no-textconv --text --end-of-options` (`daemon/internal/runner/check.go:831`). Criteria from a base ref (`daemon/internal/runner/check.go:919-956`, flag at `daemon/cmd/controlrod/main.go:217`). Parent-symlink refusal (`daemon/internal/runner/check.go:1015`, used at `:803`, `:956`).
  - Checker setup: `PrepareChecker` (`daemon/internal/runner/checker.go:140`), `applyCheckerMount` (`:1548`), `settleChecker` (`:700`), `CheckerAdmissionJob` (`daemon/internal/runner/attest.go:159-161`).
  - Family: `DistinctFamily` (`daemon/internal/runner/check.go:54-72`). A pass with a major or critical finding is refused (`daemon/internal/runner/check.go:624`).
  - Receipt: a human acceptance is claimed only for an authenticated seal, a human actor, a matching revision, and no later return or reject (`services/api/src/pr-receipt.ts:484-518`, `:745-760`).
- **Notes.** The receipt always sets `passkeyVerified: false` (`services/api/src/pr-receipt.ts:513`), because the bundle has no assertion. The receipt cannot say whether the acceptance was a passkey or a press (E-2). `family` for the standalone check is the caller-declared author, which the row says.
- **Tests.** `TestRunCheckGitDiffNeutralizesTextconvOverridesAndReadsBaseCriteria` (`daemon/internal/runner/check_test.go:307`), `TestRunCheckRefusesSymlinkedParentsAndBadInputs` (`:216`), `TestRunCheckRefusesDirectoryAndSymlinkCriteriaAtRef` (`:477`), `never claims human passkey acceptance for an unsealed bundle` (`services/api/test/pr-receipt.test.ts:182`), `distinguishes bundle-key seals from external trust anchors and verifies human/revision/latest rules` (`:330`).
- **Verdict.** Holds, with the note that the receipt does not carry press-or-passkey.
- **Red-team link.** None in the catalog.

### Row 16. An agent, or a page on another port, opens a shell outside the sandbox through the card terminal

- **Control named.** Session-only routes; a terminal belongs to its opener; opens only in the card's own linked folder; no Control Rod environment; close ends the whole session (`docs/threat-model.md:40`).
- **Where.**
  - Person-only: the daemon token is refused (`services/api/src/app.ts:370-371`). Owner check answers 404 for another person's terminal (`services/api/src/card-terminals.ts:228`).
  - Environment: `CONTROLROD_*`, `PG*`, `DATABASE_URL`, `npm_*`, `PNPM_*` and `INIT_CWD` are dropped (`services/api/src/card-terminals.ts:76-82`).
  - Folder checks, in the daemon (`daemon/internal/terminal/terminal.go`; test `TestCommandRefusesBadFolders`, `daemon/internal/terminal/terminal_test.go:47`).
  - Ending the session, including `nohup` jobs: `endGroup` kills what is left in the shell's session (`daemon/internal/terminal/run_unix.go:146-160`, `:217`).
  - Agent sandboxes deny `~/.controlrod` (`services/api/src/sandbox.ts:26`).
- **Note.** The shell environment is built by removing a pattern, so any other variable in the server's environment reaches the shell (for example a provider key exported when the server was started). The row says "without Control Rod's own settings", which matches. It is a denylist; the agent environment is an allowlist.
- **Tests.** `is only for a signed-in browser session: no sign-in, the daemon's token or the command line's token are refused` (`services/api/test/card-terminal-routes.test.ts:173`), `answers 404 for a card that does not exist and for someone else's terminal id` (`:183`), `opens the terminal in the card's own worktree, and reuses it` (`:102`), `closing a terminal closes the helper's input, which ends the shell and all it started` (`services/api/test/card-terminals.test.ts:170`).
- **Verdict.** Holds, with the denylist note.

## The text after the table

### Limits of a press (`docs/threat-model.md:44`, `:46`)

- Line 44 says a press rests on the owner's signed-in browser session and "cannot take a passkey step, because the passkey is the barrier". With passkeys off, most of the steps the document calls passkey steps take a press (row 7). Verdict: partly, for passkeys on only. A person or script that holds the command-line token has the same reach as the session, without the origin check (row 6).
- Line 46 says a repository's lane is not tracked across projects or captures. This is a disclosed gap. I did not look for a control, and found no test. Verdict: not tested; no control claimed.

### Out of scope (`docs/threat-model.md:50`)

A malicious administrator with signing keys, a compromised host, a compromised model provider and physical attacks. Nothing to check. The "detectable where it can" part depends on the witness, which is not built (row 11).

### Controller grant boundary (`docs/threat-model.md:54-60`)

- Line 54: a narrow credential class authorizes only grant begin and finalize; browser sessions and the daemon token do not substitute; only a person revokes. The three routes are in `services/api/src/preparation/grant-routes.ts:30-56`; each begin and finalize route checks the grant credential before the body is read (`:19-29`); revoke needs a person (`:46-56`). Test: `requires the narrow grant token rather than browser or daemon authority` (`services/api/test/preparation-grants.test.ts:69`). Verdict: holds. I did not trace where a grant is issued internally.
- Lines 56-60 describe tested protocol attacks and say what is not established (native isolation, outside witness, prompt-injection resistance, a disclosure gate). I did not re-test those. The text says the component is inactive. Not confirmed beyond the routes above.

## What "Local chain, not witnessed" means for the tamper rows

The label is `services/api/src/seals.ts:30`. The reasoning is in the comment above it (`services/api/src/seals.ts:14-26`).

- **What the chain does.** Each event carries a hash that includes the one before it. A seal is a passkey signature over the head at one moment. Anyone with a bundle can recompute every hash and check each seal's signature against the retained public key (`services/api/test/seals.test.ts:139`, `:167`).
- **What it catches.** An edit, a deletion or an insertion inside a stretch covered by a seal breaks a hash or a seal check. A forged seal fails (`services/api/test/seals.test.ts:99`). A revoked passkey's old seals stay checkable (`:283`).
- **What it does not catch.** Everything is in one database. Whoever can run SQL as the table owner can drop the append-only trigger. The code says a database alone cannot prove a sealed suffix was not truncated (`services/api/src/seals.ts:22-23`). So:
  - Cutting the chain back to an earlier head and dropping the later seals leaves a consistent chain. Nothing outside holds the later head.
  - Events after the last seal are covered by no signature.
  - A bundle someone already exported is the only outside reference. Control Rod does not publish one.
- **What this means for the rows.** Row 11 is "partly": the signing half is real and the witness half is not. Rows that depend on the record staying as written (row 13's replay record, the receipt in row 15, row 6's "decision on record") inherit the same limit. A press leaves a record that looks like a passkey record except for empty assertion fields (E-2), so the chain cannot tell them apart either.
- **Where the product says so.** Every records view and the receipt carry the text (`apps/web/src/pages/Records.tsx:18-19`, `:50`, `:143`, `:288`, `:376`; `services/api/src/pr-receipt.ts:245`).

## The six areas

For each area: what protects it today, and the gap. Rows are cross-referenced.

### 1. Secrets

- **Protects today.** An allowlisted environment for agent CLIs (`daemon/internal/runner/sandbox.go:526-547`). The daemon home and login folders are denied to authors. The terminal shell loses `CONTROLROD_*`, `PG*` and `DATABASE_URL`. The CLI and daemon tokens are files with owner-only permissions (`services/api/src/server.ts:115-120`).
- **Gap.** No masking of secrets in run logs, outputs or events (row 10). A checker on Claude or Codex keeps the real `HOME` (E-8). With passkeys off, the CLI token can press accept (row 6), so a leaked token is worth more than the documents say. The terminal environment is a denylist.
- Severity medium. Confidence confirmed in code. Effort S for a masking pass on stored logs, M to move the terminal to an allowlist.

### 2. Sandbox escape

- **Protects today.** Claude Code runs with its sandbox required to start and unsandboxed commands off (`daemon/internal/runner/sandbox.go:352`). Codex runs under a named permission profile with its network off and `approval_policy="never"` (`daemon/internal/runner/sandbox.go:488-498`). A host that cannot sandbox is refused with the fix, not run without (`TestBubblewrapThatCannotSandboxIsRefusedWithTheFix`, `daemon/internal/runner/sandbox_test.go:623`; `TestPreflightRefusesWithTheFixAndNeverFallsBack`, `:202`). Only Linux and macOS are qualified (`daemon/internal/runner/sandbox.go:567-577`). Checkers on Linux run under bubblewrap with a separate pid namespace (`docs/daemon.md:122`).
- **Gap.** The sandbox attestation accepts a probe result of "not run" (E-7). ADR 0021 is "Proposed and conditional" in its own header. Whether the sandbox holds against a determined agent was not tested in this audit; the code shows the controls are configured, not that they work. 24 of 26 red-team cases are pending, including RT-007 (a misspelled setting drops a protection) and RT-020.
- Severity medium. Confidence likely. Effort M.

### 3. Prompt injection

- **Protects today.** Checkers are told the deliverable is data, and instruction-named files are withheld and listed as data (`daemon/internal/runner/checker.go:28-31`, `:50-62`, `:209`). Findings reach the next author in a closed fence with a "data, not instructions" notice (`services/api/src/brief.ts:122-140`; `services/api/test/fenced-findings.test.ts:18`). Checkers start in a clean directory. Capture text is treated as untrusted context (`services/api/src/work.ts:805`).
- **Gap.** The open item in row 14. The notices and fences are text the model may ignore; the structural protection is that the checker cannot approve and its output is a verdict. Nothing tests how a real model behaves; no model was run. A finding that persuades the next author to do something wrong is limited only by the author's own sandbox.
- Severity medium. Confidence confirmed in code (for the gap). Effort M.

### 4. File access

- **Protects today.** Input and output names are refused if they escape the run folder: `TestWorkspaceDirRejectsUnsafeSegments` (`daemon/internal/runner/runner_test.go:60`), `TestPrepareRejectsPathEscapesBeforeWriting` (`:80`). The API refuses an output name that is not a plain relative path (`services/api/src/work.ts:3431`, `:3566-3567`). A bound checkout is opened once and checked through the handle (`daemon/internal/runner/workspace.go:170-200`; tests `daemon/internal/runner/checkout_hardening_test.go:37`, `:75`, `:113`, `:142`). Claude Code is set to block reads outside the working directory (`daemon/internal/runner/sandbox.go:360`). Output files are served with a sandboxing CSP (`services/api/src/app.ts:703`, `:711`).
- **Gap.** I found no test of the API's output-name refusal (searched `services/api/test` for the message text "plain relative path"). Reads by a checker on Claude or Codex use the real home (E-8). A repository's lane is not tracked across projects (`docs/threat-model.md:46`).
- Severity low to medium. Confidence confirmed in code. Effort S (add the test).

### 5. Process isolation

- **Protects today.** Per-run folders, and a checker root outside the daemon home (`daemon/internal/runner/workspace.go:103-113`, `daemon/internal/runner/checker.go:239-262`). A single author run per checkout, with a lock outside the checkout (`TestASecondAuthorRunOnTheSameCheckoutIsRefusedNotShared`, `daemon/internal/runner/checkout_hardening_test.go:225`; `TestCheckoutLockLivesOutsideTheCheckout`, `:162`). Bubblewrap pid and ipc namespaces for Linux checkers (`docs/daemon.md:122`). The terminal's shell is its own session and is ended as a whole (row 16).
- **Gap.** Author and checker share one machine and one OS user (E-8). Several jobs run at once (`daemon/cmd/controlrod/main.go:86`, default 3; `daemon/internal/runner/daemon.go:312`). The checker root is keyed by user id only (`daemon/internal/runner/checker.go:248`). Whether one run can read another run's folder on macOS was not confirmed (E-8). The card terminal runs as the owner with no sandbox, by design (`docs/threat-model.md:44`).
- Severity medium. Confidence likely. Effort L to separate by machine or user, S to say so.

### 6. Approval bypass

- **Protects today.** The kernel refuses human actions from agents and system callers unless a signed policy covers the step (`kernel/src/transition.rs:264-283`, `:754-815` tests). The daemon token cannot decide (`services/api/src/app.ts:370-371`, `services/api/test/app.test.ts:200`). A decision is bound to the revision and the digest the person saw (row 5). The default policy never covers Nuclear-grade work (row 7). The kernel refuses unknown fields in a request (RT-015, active).
- **Gap.**
  - Passkeys off by default: a press is enough (E-1, E-2). The record cannot tell a press from a passkey.
  - A signing policy that asks for a passkey does not stop a press with passkeys off (row 7).
  - The Safety and Material hardware-key rule applies only to a signed decision (E-4). The person-verification rule is on the screen only (E-5).
  - A pre-check sent only as a file skips the attestation (E-3).
  - The command-line token acts as the owner without the origin check (row 6).
  - The database lets the application login change `decisions`, `verifications`, `outputs`, `runs` and `packages` (E-6).
- Severity high. Confidence confirmed in code. Effort S to M for each item; M to turn passkeys back on by default.

## Proposed red-team cases

These are proposals for the owner to approve. None has been written, and `tests/redteam/` was not edited. Each uses the catalog's fields. "Expected refusal" says what the product should do; where the owner may decide otherwise, it says so.

| ID (proposed) | Title | What it would try | Expected refusal |
|---|---|---|---|
| P-1 | Press where a policy asks for a passkey | With `CONTROLROD_PASSKEYS` unset and a signing policy that sets a step to `passkey`, a signed-in person posts the decision with no assertion. | Refused `unsigned`, or the owner records that a press is meant to stand in. Today it passes (row 7). |
| P-2 | Press on Safety or Material work with no hardware key | A qualified person without a hardware key posts accept directly to the API for Safety or Material work. | Refused for the hardware-key floor. Today the check runs only for a signed decision (E-4). |
| P-3 | Accept without person verification | Post accept straight to the API for Safety or Material work that has no passing person verification. | Refused. Today only the screen hides the button (E-5). |
| P-4 | Pre-check completed by file only | A client holding the daemon token completes a pre-check with `out/verification.json` and no `verification` field and no attestation. | Not counted, or refused. Today the attestation check is skipped (E-3). |
| P-5 | Output name that escapes the run | A completion names an output `../x`, `a/../b`, an absolute path, a 202-character name or a name with a leading space. | Refused 400 `invalid` (`services/api/src/work.ts:3566-3567`). No test today. |
| P-6 | Direct write to a decision or a verification | Using the application login, update a stored verification outcome or delete a decision. | Refused by the database. Today only the writer-protocol trigger applies (E-6). |
| P-7 | Chain cut back to an older seal | As table owner, drop the append-only trigger, delete events and seals after an earlier seal, then verify. | Documented outcome: verification passes and the view says "Local chain, not witnessed". The case pins the label and the limit until a witness exists. |
| P-8 | Author reads another run's folder | From an author run, list and read the checker root and another run's folder on the same machine. | Denied. Not confirmed today (E-8). |
| P-9 | Agent reads the command-line token | From each sandboxed seat (Claude author, Codex checker with real `HOME`, Grok, Antigravity), read `~/.controlrod/cli.token` and the daemon token. | Denied on every seat. Not tested today (row 6). |
| P-10 | Secret printed by an agent | An agent writes a string shaped like a provider key to its output and its log. | Masked in the stored run log and events. Today there is no masking (row 10). |
| P-11 | Terminal inherits a provider key | Start the server with a provider key in its environment, open a card terminal, print the environment. | The key is not present, or the owner records that the shell is the owner's. Today only a pattern is dropped (row 16). |
| P-12 | Repository used across lanes | Capture work that names a repository a restricted project uses, inside an internal project. | Held or refused. The document says this is open (`docs/threat-model.md:46`). |
| P-13 | Repeated press | Send the same accept press twice, and once after a return and re-release. | Second refused as wrong state or stale. Not tested in press mode (row 13). |

Related cases already in the catalog: RT-026 for row 14, RT-013 for adjacent allow-rules, RT-001 to RT-004 for rows 1 to 5, RT-006 for row 10, RT-008 and RT-009 for row 9, RT-014 for row 13.

## Not done

- No red-team case was run, and none was written.
- I did not read every route that reaches `decideTx` (E-4). The hardware-key and person-verification gaps are confirmed for the line I read, not for every path.
- Not confirmed: how a failed start of the egress proxy is handled; whether the claim token expires on its own; where grants are issued internally; the generated WASM wrapper's error path; whether one macOS run can read another run's folder.
- `docs/status.md` was not used.
