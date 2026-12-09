# 01. One request, end to end

This is a self-check written by an AI agent from the code at commit `f0e238ba`. It is not an independent review.

## Summary

- The request traced: an ordinary software work package, made from the web "New work" form, written by one author run, pre-checked, checked by an independent checker run, and accepted by a person. Every claim below cites a line at the pinned commit.
- The path has more hops than the nine-step outline: a capture first becomes a draft through an intake agent run (hop 3), and a person releases the draft (hop 4) before any author run starts.
- Every state change on the package goes through one Rust function, `decide()`, called from the API through a WebAssembly build (hop 4). The server supplies every fact the kernel weighs, including whether a passkey was checked.
- By default passkeys are off (`CONTROLROD_PASSKEYS` unset). A person's "signature" is then a button press bound to the digest they were shown. The kernel is told the step is covered (`policy_signed: true`), and the decision row stores an empty assertion (hop 9).
- Two things I could not confirm from code: an external anchor of the event chain (none found), and whether a pre-check completion that carries its verdict only as an output file is checked for its attestation (hop 7).
- Forks are named in one line each and not followed.

## How to read a hop

Each hop has: what happens, with `path:line` cites; **State** (where the data lives); **Trusts** (what it takes from the previous hop without checking again); **Closed / open** (what fails closed and what fails open). Paths are relative to the repo root. Kernel, `services/api/kernel/`, `daemon/internal/runner/`, `spec/` and `docs/adr/` were read and never edited.

## Hop 1. Web intake (apps/web)

1. A person fills the New work form. On submit the form builds one text body: a header of bracket tags (`[mode:..]`, `[stage:..]`, `[author:ecosystem/model@effort]`, `[checker:..]`) then the objective (`apps/web/src/components/NewWorkModal.tsx:432`, `:461`, `:471`). It refuses `[` or `]` inside any free value so a value cannot add a tag (`apps/web/src/components/NewWorkModal.tsx:444`).
2. It sends `POST /captures` with `{ text, source: "web", lane }` and, only when a repository is chosen, a `checkout` (`apps/web/src/components/NewWorkModal.tsx:350`, `apps/web/src/api/client.ts:197`). The browser sends its session cookie, no token (`apps/web/src/api/client.ts:146`).
3. The author and checker the person picked are not fields. They travel inside the text as tags.

**State:** form state in the browser only until the request is sent.
**Trusts:** nothing from an earlier hop. The browser is not trusted; the form's checks (length, brackets) are for the person's benefit.
**Closed / open:** a bracket in a value is refused in the browser. The server must repeat any check that matters (hop 2, hop 3).
**Fork, not followed:** a repository is chosen, so a git worktree is made first through `api.materializeRepo` (`apps/web/src/components/NewWorkModal.tsx:502`) and the capture carries a `checkout`.

## Hop 2. API route (services/api/src/app.ts)

1. Every request first passes the Host check (`services/api/src/app.ts:348-353`). Every non-read request not from the daemon or CLI must carry an allowed `Origin`, or `Sec-Fetch-Site` same-origin or none; otherwise 403 `cross-origin` (`services/api/src/app.ts:355-367`).
2. `POST /captures` is registered with `asPerson`, which runs `person()` before the body is read (`services/api/src/app.ts:396`, `:649`). `person()` refuses the daemon token, accepts the CLI token only on listed routes, and otherwise needs a live session cookie of an active member (`services/api/src/app.ts:370-381`, `services/api/src/auth.ts:404`, `:433`, `:463`).
3. The body is read against the shared `CaptureRequest` schema and the data lane must be a real lane (`services/api/src/work.ts:160-171`). The handler calls `createCapture` (`services/api/src/app.ts:651-652`).

**State:** sessions in Postgres (`services/api/src/auth.ts:404`).
**Trusts:** the browser's `Origin` header (a browser sets it; a non-browser client can set any value, but also has no session cookie).
**Closed / open:** unknown or cross-origin writes are refused (closed). Body size is capped at 32 MB for captures (`services/api/src/app.ts:215`).
**Route count and list:** `inputs/api-routes.txt`.

## Hop 3. Capture, intake run and draft (services/api/src/work.ts)

1. `createCapture` strips attachment fences, checks sizes, and runs inside `command(db, "capture.create", ...)` (`services/api/src/work.ts:174`, `:207`). That executor opens one transaction on a separate database login (`controlrod_writer`) that the ordinary read pool does not have (`services/api/src/commands/executor.ts:87`, `services/api/src/db/migrations/011-roles.ts:19`).
2. The capture row is inserted (`services/api/src/work.ts:216`). It is queued for intake only if a lane was sent and the person has lane authority (`services/api/src/work.ts:211`, `:225-228`). Without lane authority the capture waits unclassified (fork, not followed).
3. "The queue" is the `runs` table. `queueRun` inserts a row with status `queued`; a partial unique index makes a second live run for the same package, revision, role and round hand back the first (`services/api/src/work.ts:847-848`).
4. A daemon claims the intake run (hop 5). The intake agent writes `package.json` into `out/`; the daemon returns it as `comp.Package` (`daemon/internal/runner/daemon.go:2249`).
5. `finishIntake` validates each draft against `WorkPackage.json`, forces status `draft` and revision 0, never lowers the data lane below the capture's lane, and inserts the package row (`services/api/src/work.ts:3780`, `:3868-3897`). The agent never picks the workflow or the author and checker; the verification block is written by the server (`services/api/src/work.ts:3881-3887`).
6. If the owner's signing policy releases routine cards, `autoDecide(.., "release")` runs here (`services/api/src/work.ts:3911`). Otherwise the draft waits for a person.
7. The release (hop 4 shows the kernel step) is a person's decision through the signed-decision route (hop 9 describes the mechanism). On allow, the package moves to `released` and an `author` run is queued (`services/api/src/work.ts:4337`).

**State:** `captures`, `packages`, `runs`, `decisions` tables and the hash-chained `events` table. Each command appends events in the same transaction (`services/api/src/work.ts:229`, `services/api/src/events.ts:85-92`).
**Trusts:** hop 2's identity and lane; the intake agent's JSON only after schema validation.
**Closed / open:** an invalid schema, unreadable card file, or non-pending capture refuses the whole intake result (`services/api/src/work.ts:3783`, `:3798-3800`). A missing lane authority fails closed to "wait for a person".
**Forks, not followed:** capture answered without a package (`services/api/src/work.ts:3804`); several cards from one capture; draft edits (`PUT /packages/:id`, `services/api/src/app.ts:680`).

## Hop 4. The kernel: `decide()` (kernel/, WASM binding)

1. The Rust function `decide(&Request) -> Outcome` is the only place a package status change is allowed (`kernel/src/transition.rs:264`). It starts from refusal and allows only the rows it names (`kernel/src/transition.rs:361`). Only the crate can build an allowing decision (`kernel/src/decision.rs:50`).
2. The rows on this path: release (draft to released, `kernel/src/transition.rs:314`), claim (released to in-work, `:315`), submit-output (in-work to in-verification, only for the claim holder, `:316-322`), submit-pre-check (`:323`, `decide_pre_check` at `:236-257`), accept (needs a pre-check that passed, `:330-334`).
3. Human-only actions need a human actor and a signature, unless the owner's policy covers the step: `NotHuman` at `kernel/src/transition.rs:275`, `Unsigned` at `:278`. A claim or submission from a non-agent is refused (`kernel/src/transition.rs:283`).
4. The WASM binding turns JSON in to JSON out and refuses anything that does not parse (`kernel/bindings/wasm/src/lib.rs:27-30`). The API loads it from `services/api/kernel/` and calls `decide_json` (`services/api/src/kernel.ts:5`, `:59-60`). A refusal becomes an HTTP error through `kernel()` (`services/api/src/work.ts:130-133`).
5. Call sites on this path: claim `services/api/src/work.ts:2244`; submit-output `:3929`; submit-pre-check `:4023`; revise `:4054`; the human decisions `:4274`. The full list is in `inputs/decide-call-sites.txt`.
6. The committed WASM is checked against the Rust source in CI by rebuilding and diffing (`.github/workflows/ci.yml:83-109`, `scripts/build-kernel-wasm.sh`).

**State:** none. The kernel reads no state of its own (`kernel/src/transition.rs:150`, `kernel/src/lib.rs:4`).
**Trusts:** every field of the request. The server decides `assertion_verified`, `digest_matches`, `policy_signed`, `author_baseline`, `claimed_by`, `owner_override_verified`, and the vendor family table (`kernel/src/transition.rs:150-205`).
**Closed / open:** unknown request, unknown state pair, or empty actor are refused (closed). A wrong fact in the request is not detected (the kernel has no way to see it).
**Not followed:** the guided-preparation guard (`kernel/src/transition.rs:286`), `OverrideIndependence`, `Return`, `Reject`.

## Hop 5. Daemon claim (daemon/)

1. The daemon polls `POST /runner/claim` with a bearer token, offering the runtimes its probe found ready (`daemon/internal/runner/daemon.go:324`, `daemon/internal/runner/client.go:97`, `:185`).
2. The route checks the daemon token (`services/api/src/app.ts:1302-1303`, `services/api/src/auth.ts:433`) and calls `claim()` (`services/api/src/app.ts:1334`).
3. `claimOnce` runs in the `run.claim` command: it enters the SCRAM gate, takes the budget lock, then scans queued runs oldest first (`services/api/src/work.ts:2016-2018`, `:2040-2041`). For an author run it checks the package is `released` or `in-work`, the data lane admits the runtime, the sandbox policy allows it, and budgets allow it.
4. For a pre-check it picks a checker runtime that is not the author's, unless a signed owner override exists (`services/api/src/work.ts:2160`, `pickChecker` at `:938-947`). It also refuses a pre-check against a deliverable that changed or already has a sticky fail (`services/api/src/work.ts:2216`).
5. For the first author claim it asks the kernel (`claim`, `services/api/src/work.ts:2244`), then `startRun` stores the run as `running`, a hash of a random claim token and a lease (`services/api/src/work.ts:2740`). The job carries the token, the policy and its digest (`services/api/src/work.ts:2750-2752`).
6. The daemon decodes the job against `Job.json`; an undecodable job is failed with its reason (`daemon/internal/runner/client.go:200`, `daemon/internal/runner/daemon.go:341-345`). Up to `Parallel` jobs run at once (`daemon/internal/runner/daemon.go:312`, `:361`).

**State:** `runs` row (status, claim token hash, lease). The daemon keeps spawn receipts and an outbox on disk (`daemon/internal/runner/daemon.go:1679`).
**Trusts:** the daemon trusts the server's job. It checks the shape and, in hop 6, the policy digest. It cannot tell a truthful job from a different one.
**Closed / open:** a missing runtime, a held budget, a sticky fail, or no independent runtime leaves the run queued with a stated hold (closed). A lost lease marks the run lost (`services/api/src/work.ts:2857`).
**Independence is judged twice.** At claim by runtime name (`services/api/src/work.ts:916-923`, `:938-947`). At completion by vendor family in the kernel (hop 8).
**Fork, not followed:** imported work, and prepared (guided-preparation) runs.

## Hop 6. Sandbox and run (daemon/internal/runner, ADR 0021)

1. For an agent CLI, `execute` refuses to start unless the job carries a sandbox policy whose digest equals the one the run records, the driver is `native-cli`, reads are denied and only the workspace is writable (`daemon/internal/runner/daemon.go:1785`, `daemon/internal/runner/sandbox.go:54-82`). There is no unsandboxed fallback (`daemon/internal/runner/sandbox.go:49`).
2. Host preflight needs the sandbox's helper programs (`daemon/internal/runner/daemon.go:1789`, `daemon/internal/runner/sandbox.go:706-728`).
3. `Command` requires the policy again and builds the child with an allowlisted environment (`daemon/internal/runner/runtime.go:381`, `:400`). The launched file is the one whose digest the probe or pin names, checked again at launch (`daemon/internal/runner/daemon.go:1973`, `daemon/internal/runner/artifact.go:561`).
4. A checker also gets a clean directory, the deliverable read-only, scratch only, and a before-and-after hash of the deliverable and its login directory (`daemon/internal/runner/daemon.go:2032-2039`, `daemon/internal/runner/checker.go:1548`, `:700`). With no read-only mount available the check cannot count (`daemon/internal/runner/checker_mount_other.go:12-13`).
5. The process runs under a lease clock; the daemon stops it when it loses contact for a whole lease (`daemon/internal/runner/daemon.go:1806-1809`). After the run a bound checkout is read again and must match (`daemon/internal/runner/daemon.go:2197`).
6. The sandbox policy itself is made by the API: denied reads (home, credential stores, `/mnt`), and the allowed hosts (`services/api/src/sandbox.ts:23-27`, `:142-155`).

**State:** workspace and run home on the daemon's disk, removed after the completion is stored (`daemon/internal/runner/daemon.go:1684-1689`).
**Trusts:** the policy contents, from the server. The digest equality is between fields of the same message. I found no signature by the server on the job (searched `daemon/internal/runner/client.go` for `Verify|signature|Signature|ed25519`: no match; the only credential is the bearer header at `daemon/internal/runner/client.go:97`).
**Closed / open:** no policy, bad digest, missing sandbox helper, or an unverifiable executable refuses the launch (closed). The fake runtime is not sandboxed (`daemon/internal/runner/daemon.go:1781`); the API offers it only where `CONTROLROD_ALLOW_FAKE=1` (`services/api/src/app.ts:1329`).
**ADR status:** ADR 0021 says "Proposed and conditional" in its header (`docs/adr/0021-native-cli-sandboxes.md:3`; list in `inputs/adr-status.txt`).

## Hop 7. Evidence upload and server verification

1. The daemon puts the completion (status, outputs, trace, and for a checker the verdict and a signed attestation) in its outbox, then sends it to `POST /runner/runs/:id/complete` with an idempotency key (`daemon/internal/runner/daemon.go:1679`, `daemon/internal/runner/client.go:338`, `services/api/src/app.ts:1354-1356`). (`POST /runner/runs/:id/evidence` is a different thing: process-ownership evidence after a restart, `services/api/src/work.ts:2551`.)
2. `complete` runs in the `run.complete` command. It requires the claim token (`services/api/src/work.ts:3483`), replays the same key's receipt, and refuses a completion after the lease expired (`services/api/src/work.ts:3484-3490`).
3. `applyCompletion` checks output names, the trace against the frozen checkout, and that an author run wrote something (`services/api/src/work.ts:3547`, `:3618`). Outputs are stored as bytes in Postgres (`services/api/src/work.ts:3687`).
4. For a pre-check on a counted provider, `verifyCountedAttestation` checks the daemon's ed25519 signature against the enrolled key, the run, check id, model, deliverable digest, verification digest, policy digest, equal workspace hashes, a non-failed probe, a registered model and vendor host, and a single-use nonce (`services/api/src/work.ts:3632`, `services/api/src/run-attestation.ts:194-300`, `:226`, `:393`). A bad attestation turns a success into a refused run that cannot count (`services/api/src/work.ts:3646-3657`).
5. A failed apply is recorded as a refused run, not applied (`services/api/src/work.ts:3502`). Then the matching `finish*` function runs and the next step is queued (`services/api/src/work.ts:3701-3706`). For the author: `finishAuthor` asks the kernel `submit-output`, sets `in-verification`, and queues the pre-check (`services/api/src/work.ts:3929`, `:3934`).

**State:** `runs`, `outputs` (bytes), `events`, `daemon_signing_keys`, attestation nonces.
**Trusts:** the daemon's reported outputs, trace and verdict. The attestation signature proves a key enrolled for the organization signed those bytes. The key is enrolled on first use (`services/api/src/run-attestation.ts:449`; one organization assumed, `:312`).
**Closed / open:** wrong token, stale lease, bad trace, or bad attestation is refused (closed). The attestation is checked only when the completion carries `verification` or `criterion_results` (`services/api/src/work.ts:3626-3628`). The probe result `not-run` is accepted (`services/api/src/run-attestation.ts:258`). The endpoint must say it was not enforced (`services/api/src/run-attestation.ts:261`).
**Not confirmed:** whether a pre-check completion with no `verification` field but a `verification.json` output file skips the attestation check. `finishPreCheck` reads that file (`services/api/src/work.ts:3941-3949`) and I found no other reader of `attestation_verified` than the record writer (`services/api/src/work.ts:4018`; search: `grep -n attestation_verified services/api/src/*.ts`). Needs a test to settle.
**Fork, not followed:** non-counted providers (fake, practice), a stopped run, a lost run, and late completions (`services/api/src/work.ts:3517`).

## Hop 8. Independent checker

1. The pre-check run is queued when the author's output lands (`services/api/src/work.ts:3934`). At claim the server picks a runtime other than the author's (hop 5, `services/api/src/work.ts:2160`) and the daemon runs it as a checker (hop 6).
2. At completion `finishPreCheck` builds the verification record. The independence block records author and checker provider and model, and whether the runtime was shared (`services/api/src/work.ts:3964-3966`, `:4011-4016`). The kernel then decides `submit-pre-check` (`services/api/src/work.ts:4023-4035`).
3. The kernel refuses unless the submitting agent is the named checker, is a different baseline from the author, and is from a different vendor family (a provider not in the table counts as possibly the same) or an owner override was verified (`kernel/src/transition.rs:236-257`, `:135-146`). The table is read from `daemon/internal/runner/models.json` (`services/api/src/vendor-families.ts:13-17`).
4. The record is inserted (`services/api/src/work.ts:4039`). If the outcome is not a pass and rounds remain (`MAX_ROUNDS` is 3, `services/api/src/work.ts:107`), the kernel is asked to `revise` and a new author round is queued (`services/api/src/work.ts:4052-4059`). On a pass, `autoDecide(.., "accept")` runs where the owner's policy allows it (`services/api/src/work.ts:4062`).
5. A fail on a given deliverable digest sticks: a later pass on the same bytes is not admitted without a signed override (`services/api/src/checker-attempts.ts:269-292`, `services/api/src/work.ts:3667`).

**State:** `verifications`, `checker_attempts`, `checker_queued_digests`, events.
**Trusts:** the provider name on the run row (set by the server at claim); the model name from the daemon's trace (used for the record and the registry check, not for the kernel's independence test); the findings and evidence list the checker wrote, after schema checks (`services/api/src/work.ts:3960-3962`). When the checker sends no evidence list, the server writes one item whose custody says the checker generated it (`services/api/src/work.ts:3986-4003`).
**Closed / open:** a same-family check is refused unless overridden (closed); an unknown provider is treated as the same (closed). Author and checker run on the same daemon and machine when one daemon serves both; independence is at vendor-family level, not machine level. I found nothing that separates the two homes beyond the per-run workspace (not confirmed beyond hop 6).
**Fork, not followed:** owner override of independence (`services/api/src/work.ts:3215`), owner policy allowing the same agent to check (`services/api/src/work.ts:3069`), requeue and recheck.

## Hop 9. Human decision, seal and anchor

1. The person opens the card. The server lists each decision as allowed or refused by asking the kernel as if the person had signed (`services/api/src/work.ts:4113-4172`). Each entry says `signature: "direct"` only if the passkey mode is on and the step is not covered by policy; otherwise `"none"` (`services/api/src/work.ts:4140`).
2. The web client, for `"none"`, sends the decision with the digest of what the person saw (`apps/web/src/lib/decide.ts:188-191`, `apps/web/src/components/DecisionBar.tsx:66`). For `"direct"` it asks for options, signs with the passkey, and sends the assertion (`apps/web/src/lib/decide.ts:192-198`). The route verifies any assertion and that it names this package, kind and revision (`services/api/src/app.ts:763-781`).
3. `decideTx` runs in `decision.apply` (`services/api/src/work.ts:4182`, `:4232`). It reads the owner's signing policy, checks the person's authority and any hardware-key rule, recomputes the subject digest of exactly what is on record, and refuses a press whose `expected_subject_digest` differs (`services/api/src/work.ts:4248-4270`).
4. **Default mode:** `pressed = !passkeysOn() && human && !signed && ...` (`services/api/src/work.ts:4252`, `services/api/src/passkeys.ts:8`). The kernel is then told `policy_signed: true` (`services/api/src/work.ts:4283`), which makes `Unsigned` unreachable (`kernel/src/transition.rs:270-278`). The stored decision holds empty assertion fields (`services/api/src/work.ts:4297`).
5. The kernel decides `accept` (`kernel/src/transition.rs:330`; the call at `services/api/src/work.ts:4274`, `:4287`). The decision row, the status change and the `decision.accept` event commit together (`services/api/src/work.ts:4314`, `:4352`).
6. **Seal:** acceptance does not seal anything. A member seals the chain later with a passkey, over the head they were shown (`services/api/src/admin.ts:782-789`, `services/api/src/seals.ts:56-85`). `chain.seal` needs an assertion whatever the passkey setting (`services/api/src/admin.ts:787`); the web falls back to a passkey on `signature-required` (`apps/web/src/lib/decide.ts:272-280`).
7. **Anchor:** I found no anchor outside the installation. The code says so: every view and bundle states "Local chain, not witnessed" and `witnessed: false` (`services/api/src/seals.ts:30`, `:216`, `:324`). `services/api/src/anchors.ts` is something else: it checks that quoted text exists in a diff.

**State:** `decisions`, `packages.status`, `events` (append-only by a trigger, `services/api/src/db/schema.ts:118`), `chain_seals`.
**Trusts:** the subject digest the person was shown (hop 3 built it; `subjectOf` at `services/api/src/work.ts:603`); the pre-check on record, written in hop 8.
**Closed / open:** wrong person, missing authority, stale digest, missing pre-check, or missing reason is refused (closed). With passkeys off, no cryptographic signature is made at acceptance (open by design: `services/api/src/passkeys.ts:1-7`). The `events` table cannot be updated by the application, but the writer login holds update and delete on every table except three rule tables, including `decisions` and `packages` (`services/api/src/db/migrations/011-roles.ts:19`, `:21`; I found no trigger on those two tables other than ownership, dependency and preparation triggers).
**Forks, not followed:** policy-signed acceptance (`autoDecide`, `services/api/src/work.ts:4201`); send-back (`return` makes a new draft revision, `services/api/src/work.ts:4323`); accept with findings; reject.

## Hop 10. Receipt and offline verify

1. After accept, if the card had a checkout and the lane is public or internal, a draft pull request is opened with a text summary from `prBody` (`services/api/src/work.ts:4341`, `:4662`, `:4829`). That summary is not the signed receipt. It states the check outcome and runtimes.
2. A person downloads the inclusion proof: the event chain from the first event to the first seal that covers the package's last event (`services/api/src/app.ts:971-974`, `services/api/src/seals.ts:283-297`).
3. `pnpm cr receipt` builds a Markdown receipt from that bundle offline, and `pnpm cr verify` checks the bundle with no database (`scripts/cr.mjs:546-560`, `services/api/src/pr-receipt.ts:148`, `services/api/src/verify-bundle.ts:69`).
4. `verifyInclusion` recomputes every event digest and link, then checks the covering seal's head, the key recorded in the chain, and the passkey signature (`services/api/src/seals.ts:337-346`, `:349`, `:370`). Without a seal it reports "no seal covers these entries" (`services/api/src/verify-bundle.ts:132`). A trusted key can be pinned on the command line (`services/api/src/verify-bundle.ts:114`).
5. The bundle holds events, which record digests of decisions and outputs. It does not hold the output bytes or the decision rows.

**State:** the bundle is a file; the source is `events` and `chain_seals`.
**Trusts:** whoever holds the bundle trusts the key they pin; without a pinned key the report says to confirm the key belongs to the signer outside the file (`services/api/src/verify-bundle.ts:129`).
**Closed / open:** a broken link, a missing seal for the last event, a bad signature, or a segment that runs past its seal fails (closed). Truncation after the last seal is not detectable by the file alone (`services/api/src/verify-bundle.ts:134`).

## Hops where the trace could not be completed from code

- **Anchor outside the installation.** No external anchor exists in the code I read. Searched: `witness|rekor|opentimestamps|rfc ?3161` in `services/api/src` (only the "not witnessed" statements).
- **Attestation on a pre-check with only `verification.json`.** Not confirmed either way (hop 7). Searched: `attestation_verified` across `services/api/src`.
- **Server-to-daemon job authenticity.** No signature on the job found (hop 6). Searched: `Verify|signature|Signature|ed25519` in `daemon/internal/runner/client.go`, no match.
- **What stops one machine's author and checker sharing state.** I read the daemon's workspace and checker setup only at the function level (`daemon/internal/runner/checker.go:105`, `:1548`); I did not trace per-run home separation line by line. Not confirmed.
- **What the real author and checker CLIs do inside the sandbox.** Reading code cannot show that. No benchmark or run was made.

## Notes for later sections

- `work.ts` holds capture, queue, claim, completion, decisions, publish and the office view in 4873 lines, with about 100 route handlers in one `app.ts` (`inputs/api-src-file-sizes.txt`, `inputs/api-routes.txt`).
- `passkeysOn()` is read in at least `services/api/src/work.ts:4140`, `:4252` and `services/api/src/admin.ts:484`, `:519`, `:917`, `:964`. Every site is a separate decision about what a press is worth.
- `pressed` sets the kernel's `policy_signed`, so the kernel's "unsigned" floor is satisfied by a server flag (hop 9). The kernel cannot tell a policy from a press.
- Package status moves are enforced by the kernel through API code only. The database does not guard `packages` transitions (no lifecycle trigger found on it); `events` is guarded.
- Independence has two implementations: runtime-name at claim (`services/api/src/work.ts:916-923`) and vendor family in the kernel (`kernel/src/transition.rs:135`), plus a third "for the record only" (`services/api/src/work.ts:960`).
- The attestation endpoint check requires the string "endpoint not enforced" (`services/api/src/run-attestation.ts:261`); `not-run` probes count as fine (`:258`). ADR 0021 asks for an in-run probe (`docs/adr/0021-native-cli-sandboxes.md`, "Attestation inside every run").
- Intake is an agent run on the same queue as author and checker runs; its output becomes the package. The intake path is not covered by the kernel (a capture is not a package).
- Author and checker choices travel as text tags in the capture (`apps/web/src/components/NewWorkModal.tsx:471`); the server parses them back (`services/api/src/work.ts:1018`).
- The event chain takes an exclusive table lock on every append (`services/api/src/events.ts:92`): one serial writer for the whole installation.
- The key for daemon attestations is enrolled on first use and `soleOrg` assumes one organization (`services/api/src/run-attestation.ts:312`, `:449`).
- ADR 0021's header still says "Proposed and conditional" while the code depends on it (`docs/adr/0021-native-cli-sandboxes.md:3`).
- `.nuclear/` is the largest folder by lines (`inputs/lines-per-top-folder.txt`).
