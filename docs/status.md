# Status

As of 2026-12-21. Control Rod is pre-alpha and runs on one machine. One person uses it out of the box, and a team can share it over an HTTPS address ([team.md](team.md)). Nothing here is a compliance claim or an engineering-acceptance claim.

This page is a map, not a ledger. The evidence for each item is in its change record under `.nuclear/changes/`, and the plan that orders the work is the owner-held Control Rod Platform Plan (see [docs/README.md](README.md)).

## What works on `main`

| Area | What exists | Where to read more |
| --- | --- | --- |
| Kernel | Rust decision functions for every state change; WASM binding used by the API | `kernel/`, [ADR 0003](adr/0003-languages-by-layer.md) |
| Contracts | TypeSpec in `spec/`; OpenAPI, JSON Schema and types generate from it | [ADR 0005](adr/0005-contracts-typespec.md) |
| API and database | Fastify API, Postgres with checksum-locked migrations (`services/api/src/db/migrations/`), passkey sign-in, tenancy, an append-only event chain with seals and inclusion proofs; an audit export for a time window (`GET /records/export`); `pnpm cr verify` checks a downloaded proof or export offline ([auditing.md](auditing.md)) | `services/api/`, [ADR 0004](adr/0004-backend-fastify.md), [ADR 0006](adr/0006-postgres-everywhere.md) |
| Run daemon | Claims jobs under a lease, launches Claude Code, Codex, Antigravity, Grok or OpenCode, uploads evidence, ends finished runs. Outbound egress filtering (`CONTROLROD_EGRESS_FILTER`) is on by default for real runtimes (set `CONTROLROD_EGRESS_FILTER=0` to disable). An author run or a check that started a process under the filter sends a record of the connections the proxy saw, which is chained and shown in the review drawer; it covers only programs that honour the proxy settings, the daemon reports it, and intake runs and a standalone `controlrod check` are not recorded | `daemon/`, [daemon.md](daemon.md) |
| Sandboxes | One recorded sandbox policy per run; native CLI sandbox launch with a preflight and no unsandboxed fallback | [ADR 0021](adr/0021-native-cli-sandboxes.md) |
| Chat | A fresh source install can open Chat when an assistant is ready. Deep research reports who checked the claims. Open in Code prepares an editable draft that you submit separately. | [Chat guide](chat-pilot.md) |
| Web app | The Code board (slice M1) with lenses, swimlanes, saved views and default-view guard (slice M2), quick add and capture cards (slice M4), card actions with a Move to menu (slice M3), and a read-only agent panel in the review drawer and office card (click-to-talk slice S1), a per-card Workflow choice (Playbook, Superpowers, Pocock or Pocock Superpowers, separate from Light/Nuclear; [packs/workflows](../packs/workflows/README.md)), attention signals (a Needs-you count in the tab title, opt-in browser notifications for new Inbox items, `N` to the next card that needs you, and a `?` shortcut list), the board sorting cards that need you to the top of each column, a spinner only while a run is running, and a "Fallback: ran as X (requested Y)" line on runs, Software and Capital Projects mode toggle, `New work` modal with local workspace repo materialization (`GET /repos`, `POST /repos/materialize`; Cycle 1: `claude` and `codex` runnable), inbox, packages, criteria editing, the Plant view (one facility drawn in plan, with an annunciator, a reactor core lit by working agents and control rods that follow SCRAMs; the fifteen office themes archived under Advanced), roster, records, spend, policies and administration. An accepted package's review drawer offers an Acceptance receipt: a preview you can trim, then download or print, made in the browser from existing records ([acceptance-receipt.md](acceptance-receipt.md)). What left the machine and work authored outside Control Rod show as not recorded yet | `apps/web/`, [office-view/](office-view/), [overlay-themes/](overlay-themes/) |
| Install | One line installs the app and the `controlrod` command on a Mac, Ubuntu 24.04 and 26.04, and Windows 11 through WSL. It needs a published release that carries the installer for that machine (see [the release gap](#known-failures-and-rough-edges)) | `scripts/install.sh`, `.github/workflows/desktop-installers.yml` |
| Terminal | `controlrod` on its own opens a session in the terminal: your cards, a task line, card shells and coding agents in one frame, and Release or Accept signed with a security key. `controlrod cards`, `answer` and `note` work with cards from any shell | `daemon/internal/tui/`, `scripts/cr.mjs` |
| Guided preparation | Rough request to confirmed requirements to pinned release to criterion-based acceptance | [guided-preparation.md](guided-preparation.md) |
| Quality gates | In CI: typecheck and tests for TypeScript, Rust, Go and Python, contract-drift check, licence gate, SBOM, change-record validation. In `tools/`: public-claims, originality and the source-mode offline-asset check run in the CI `gates` job; the built-app scan (`pnpm --filter @control-rod/web run check:dist`) runs in the CI `typescript` job | `.github/workflows/ci.yml`, `tools/` |

## What is stubbed or planned

- `policies/` (Cedar floors and QA overlays), `connectors/`, `runtimes/` and `deploy/` are placeholders.
- `packs/software/` is populated with shared software roles (`software-author`, `software-author.tools`, `software-pre-check`), `templates/`, `typicals/`, and depth-2 `bugfix`, `feature`, and `migration` intake playbooks (`roles/intake.md`). Capital-projects domain playbooks beyond the test fixture remain to be added.
- Board redesign slice M5 (the card view with its Activity tab) is built; slices M6 to M8 (code and document review, the visual pass) are designed in `docs/superpowers/plans/2026-11-06-board-redesign.md` and not yet built. The Activity tab shows every sandbox attestation claim as "not established" until the daemon's attestation probes (workbench plan task 6.5) record per-claim results. The program gap analysis (`docs/superpowers/specs/2026-11-08-program-gap-analysis.md`) ranks what comes after them.
- In `New work`, 4 of the 9 CLI ecosystems are disabled ("Not yet runnable"): Cursor Agent, GitHub Copilot CLI, Aider and Cline CLI (`runnable` in `apps/web/src/lib/runtimes.ts`). Antigravity runs on macOS only, Grok on macOS and Linux, and OpenCode on Linux (it does not start on macOS yet, #505). `claude` and `codex` author in a repository checkout on their own; `grok` and `opencode` do when picked (change record `checkout-authors`); Antigravity never does. Workspace and branch selections bind into daemon runs through typed checkout custody (linked worktrees only, #135); the selected author and checker runtime, model and reasoning effort travel as typed claim fields (#175).
- The agent plugin (`plugins/controlrod/`, for Claude Code, Codex, and Cursor) is a preview. Its Claude Code manifests validate and it installs from a local checkout, and the Cursor rule is packaged at `plugins/controlrod/.cursor/rules/controlrod-check.mdc`; installing from GitHub, the Codex install, and a check started from a skill with live sign-ins are not yet verified. `pi` is not packaged.
- Hosted deployment, organization-wide controls, and independent witnessed evidence.
- Sandbox confinement is qualified on WSL2, native Linux and macOS for author launches of Claude Code and Codex. Native Linux and macOS passed the launch qualification in CI (the `platforms` workflow) without a real login; the live-login check has run only on WSL2. Starting the whole app on macOS is unverified.
- In the places checked, the web app made no third-party request. Inter and JetBrains Mono ship with the app (`apps/web/public/fonts/`, licences in `OFL-Inter.txt` and `OFL-JetBrainsMono.txt` beside them and in `THIRD_PARTY_NOTICES.md`). Map tiles load only when `CONTROLROD_MAP_TILE_URL` names a source; unset, the GeoJSON preview draws its shapes without tiles. Two checks back this up. First, `pnpm --filter @control-rod/web run check:dist` builds the web app and runs `tools/check_offline_assets.py --dist` on it, and runs in the CI `typescript` job: a text scan of the built `.js`, `.mjs`, `.css` and `.html` files for hard-coded `http`, `https`, `ws` and `wss` URLs against an allowlist. It cannot see a URL that code builds at run time, and it does not scan images, fonts or source maps. (The source-mode check of the HTML and CSS files does run in the CI `gates` job.) Second, `apps/web/e2e/no-third-party.spec.ts` runs in Chromium, by hand and not in CI, with outside requests, websockets, beacons and link hints recorded and failed. Its last saved run had 23 tests, all passing: 14 places, the case view, the themes page, one GeoJSON preview and 6 self-tests that inject an outside request to prove the recorder catches it. It uses a mocked API, so it does not cover what real data might link to, and it covers the map only with the tile setting unset. `/themes.html` (a design-preview page that crashes on mount for an unrelated reason) is loaded and its requests are recorded, but nothing on the page is checked. This is not a guarantee about every page with real data, and the API and daemon still make the outside calls listed in the README.
- Phase 6 remaining work: the protected red-team suite (6.4), attestation probes (6.5) and the protected kernel changes (6.6 to 6.8). The red-team items and kernel changes need an owner signature.

## Scope focus and frozen areas

To keep engineering effort concentrated on core verification, confinement, and maintainability, current work is split into focus areas and frozen (maintenance-only) areas.

### Focus areas

- **Standalone check, GitHub Action, and editor plugins:** `controlrod check`, the GitHub Action, and editor integrations so teams can run independent checks without adopting the full web stack first.
- **Two-vendor hermetic autonomy harness and OS confinement:** running independent author and checker sessions under OS-level confinement without unsandboxed fallback.
- **Reproducible `bench/cross-check` empirical reporting:** repeatable benchmark runs with recorded inputs, outputs, and digests.
- **Local-model runtime and Cedar policy enforcement:** a generic OpenAI-compatible local runtime paired with real Cedar policy evaluation in `policies/`.
- **Core API and daemon modularization:** splitting orchestration, repository custody, and run-lifecycle code in `services/api/` and `daemon/` along explicit boundaries ([module-boundaries.md](module-boundaries.md)).

### Frozen (maintenance-only) areas

These areas take bug fixes only; new features are not being added:

- **Archived office themes:** the 15 archived office themes under `apps/web/src/features/office`.
- **Procedural 3D plant and theme art generators:** `tools/plant3d`, `tools/theme_art_*.py`, and `tools/build_office_worlds.py`.
- **Long-tail bespoke CLI adapters:** custom CLI adapters beyond tier-1 runtimes plus a generic OpenAI-compatible local runtime.
- **Full Web-to-TUI feature mirroring:** the TUI stays focused on fast task entry, status, shell, and hardware-key signing rather than mirroring every web view.

## Known failures and rough edges

These are failures recorded in merged or open pull requests, not guesses.

- [Chat pilot #593](https://github.com/FlyFission/Control-Rod/pull/593) reproduced 13 local Go failures on the unchanged base (026c06c) in a restricted development environment. Linux runner tests reported denied Unix sockets and network namespace operations, and a plain terminal test did not see the expected shell history entry. Keep those tests enabled and compare the regular CI runners before attributing failures to Chat.

- **Hosted Linux test sandbox, 2026-12-24 (issue #567).** Full daemon test run was not green: runner fixtures hit restricted bubblewrap/socket access, injected instruction ancestors and credential-store inspection restrictions; the terminal history test also failed. Governance package tests, race detector and CLI audit tests passed. Native platform checks and normal CI remain required.

- **Install line, checked 2026-12-21.** v0.3.1 carries installers for Mac, Windows and Linux. The public install line put it on a clean Ubuntu 24.04 container, and `controlrod start` served the app there. That container had no agent signed in, so no card was run. Not yet tried by hand: the line on a real WSL machine or a Mac, and the Windows installer.
- **The Mac app is not notarized.** No Apple signing secrets were set on the repository on 2026-12-21, so release builds are signed ad hoc and macOS asks for one approval in System Settings when the file was downloaded in a browser ([install guide](https://flyfission.github.io/Control-Rod/docs/install/)); the install line avoids that step.
- `TestOpencodeLinuxBridgeDrivesOneTurn` in `daemon/internal/runner` fails when `HOME` is under `/tmp`. With `HOME` elsewhere it passes (checked 2026-12-21, Ubuntu on WSL2).

- `command-boundary` SEC-01 and SEC-03 pass. The run used a test database started from the PostgreSQL 17 programs on a Mac (`CONTROLROD_TEST_PG_DIR=/opt/homebrew/opt/postgresql@17/bin`), which [test-database.md](test-database.md) calls host-server mode. `pnpm test test/command-boundary.test.ts` in `services/api` reported 33 passed. The bundled mode was not run for this check.
- A `TEST_DATABASE_URL` that points at a trust-authentication server is now refused up front, with a plain message. It no longer fails those tests later. This was checked against throwaway servers. Trust was refused. A password-checking (`scram-sha-256`) server was accepted. A server that was not running got a separate network message. The guard only proves the server rejects a wrong password. It does not prove the server is a test server, so a separate check also refuses a `TEST_DATABASE_URL` whose host is not loopback or a unix socket unless `CONTROLROD_TEST_ALLOW_REMOTE_DB=1` is set. That check reads the host name only and cannot tell a test server from a real one on this machine.
- Codex feature qualification: if the installed Codex turns on features Control Rod has not qualified, the run switches them off and goes on. If the feature list cannot be read, the run is refused. `TestCodexSwitchesOffNewFeaturesInsteadOfRefusing` covers both, and it passed.
- On a Mac with `codex-cli 0.172.0`: The Go runner tests in `daemon/internal/runner` pass, including `TestInstalledCodexLeavesOnlyQualifiedFeatures`. That test logged "the installed Codex turns on [mcp_lazy_stdio_startup]; runs switch them off".
- Cross-browser smoke: `apps/web/e2e/smoke-cross-browser.spec.ts` was run by hand with `pnpm exec playwright test e2e/smoke-cross-browser.spec.ts --project=chromium --project=firefox --project=webkit --reporter=list`. Chromium and WebKit passed (8 passed).
- Firefox did not start on macOS 27.2.1: Playwright's Firefox exited with "Could not find profile folder." On Ubuntu under WSL2 the smoke tests passed in Firefox on 2026-12-21, with the repaired fake API from pull request #530; WebKit did not start there.
- `apps/web/e2e/phase3-exit.spec.ts` had stopped working on `main`. Its mocked API answers were out of date, and two of its expectations were stale: the Office place had become the Plant, and the project buttons had become a project combobox. It is repaired. On Chromium it now reports 5 passed, 1 skipped (`phase3-exit-after.txt`).
- CI runs the browser specs on Chromium only (the `web-e2e` job in `ci.yml`). Firefox and WebKit are run by hand.
- Real Claude Code and Codex runs with a real login have been made on WSL2 and macOS. On 2026-12-21, five of five real cards on a Mac went from task to accepted with no presses. On native Linux and macOS the same launch is qualified against a scripted provider in CI. Starting and running `pnpm cr start` end-to-end on macOS remains unverified live in CI.

R1.1 author-session verification was limited by this workspace: API dispatch and the daemon suite could not bind loopback, the API suite could not start its test database, and the daemon integration could not inspect its child process. These checks need a host rerun; see the [R1.1 verification record](../.nuclear/changes/r1-1-worktree-daemon-runs/verification.md).

## Dependency holds

Some Dependabot bumps are deliberately not merged. They are tracked in the [collaboration guide](collaboration.md#dependabot).
