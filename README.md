# Control Rod

**Your coding agents, at one table. One builds, a different one checks, and you step in only where you choose.**

[![CI](https://github.com/FlyFission/Control-Rod/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/FlyFission/Control-Rod/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-0a8b99)](LICENSE)
[![Status: pre-alpha](https://img.shields.io/badge/status-pre--alpha-ffb020)](docs/status.md)
[![Telemetry: none](https://img.shields.io/badge/telemetry-none-22f59e)](docs/threat-model.md)

![A 30-second tour of Control Rod with sample data: the board where cards move on their own, a card opened to show what it needs, the workflow view where you pick which agent writes and which checks, the Inbox where you sign off, the Control Room with subscription gauges, and the Plant view with its SCRAM switch.](docs/assets/readme/tour.gif)

*A 30-second tour, shown with sample data.*

Control Rod is a free, open-source app that runs on your own machine. It drives the agent command lines you already sign in to, so there are no API keys to add, no account to make, and no telemetry.

**[Download for Mac, Ubuntu and Windows](https://flyfission.github.io/Control-Rod/download/)** · [Try the blind check on any branch](#try-the-blind-checker-in-30-seconds) · [Install from source](#install-the-full-workspace) · [What works today](docs/status.md)

- **A council, not one agent.** Seat Claude Code, Codex, Antigravity and Grok (the last two on macOS). Pick who writes and who checks for each project.
- **No agent grades its own homework.** A different vendor's agent checks only the diff and the test results, without the author's reasoning.
- **You choose where you step in.** Sign every step, only the final accept, or let routine work through. One SCRAM press stops everything.

> **Pre-alpha, built in the open.** Works end to end on one machine for one person. Public wording is linted by script for unqualified claims, and every research figure is read from recorded inputs. Read [what works today and what is stubbed](docs/status.md), or explore the [200-perspective front-door review](docs/research/outside-perspectives-2026-11/README.md) (a scripted rubric over modeled personas, not real user interviews).

---

## How it works

Drop in what you want built. One agent works inside an isolated git worktree while a **different vendor's agent** checks only the diff and test evidence behind a blind wall. A deterministic **Rust/WASM kernel** decides every state transition, and by default your passkey signs every acceptance before the work is handed over (you can also sign each release, or choose to let routine work through on its own). Each accepted change exports a tamper-evident **PR receipt** anyone can check offline: on its own, that the record is whole and sealed with the key it carries; with `--trusted-key`, that the seal was made with a key they already trust.

![The Control Rod Board with sample data: cards move from Ready through Agent working, Being checked, Needs a reviewer, and Ready to accept to Accepted, with warm amber reserved only for cards waiting on you.](docs/assets/readme/app/board.png)

*The Board, shown with sample data.*

![Control Rod multi-agent council loop: your released brief feeds an isolated author worktree, crosses a blind wall that strips author reasoning, enters a cross-vendor blind checker, and seals an offline-verifiable PR receipt under Rust/WASM kernel custody.](docs/assets/readme/council-loop.svg)

---

## Why builders use Control Rod

- **One table for the subscriptions you already pay for ($0 API markup).** Control Rod drives the signed-in CLIs on your machine, never reads or stores login tokens, and shows live **5-hour and 7-day reserve gauges** in the Control Room so a rate-limit window never stalls a feature unannounced.
- **Blind cross-vendor verification on by default.** Every deliverable is checked by an agent from a different vendor family before it reaches your Inbox. Author prompts, chain-of-thought, and self-justification are stripped at the blind wall so the author cannot talk the checker into agreeing. If you only have one vendor installed, you can write a reason and sign an explicit override on the record.
- **Dynamic council routing & logged stand-in failover.** View your active council as a live block flow diagram or decision matrix (`/workflow`). When an author CLI is signed out or missing at dispatch, a seated stand-in can take the author role on the record (`Fallback: ran as …`), while checker seats never fail over to shop for a pass.
- **Per-card skill workflows (`Superpowers`, `Matt Pocock`, `Nuclear`).** Run a card on the plain Playbook, Jesse Vincent's **Superpowers**, **Matt Pocock's** skill stages, or their **Pocock Superpowers** hybrid—generated from pinned MIT commits and SHA-256 locked—paired independently with **Light** or **Nuclear** context depth.
- **You choose where you step in.** Each project's settings say what needs your passkey (Touch ID, Windows Hello, or a hardware security key). *Balanced* is the default for new projects: a card starts on its own once its plan is drafted, and you sign each accept before the work is handed over. *Everything* signs every step. *Light* is there if you choose it: a card starts on its own, a pass from the checker is accepted on its own, and the work opens as a draft pull request, all without your passkey. A project with no saved settings asks at every step. Safety work, restricted lanes and Nuclear-grade projects always ask. **SCRAM** stops everything with one press, and restarting after it is always signed.
- **A shareable PR receipt anyone can check offline.** Export a provenance receipt (`pnpm cr receipt`) and check it against its sealed inclusion proof anywhere, without a server, via `pnpm cr verify`. On its own, that shows the record is whole and was sealed with the key the file carries. Add `--trusted-key <sha256>` with the signer's key from a source you trust, and it also shows the seal is theirs ([how](docs/auditing.md#checking-against-a-key-you-already-trust)). Or run the standalone blind checker on any git branch in 30 seconds.

**Where it sits ([ADR 0026](docs/adr/0026-gate-over-outside-workspaces.md)).** You can keep launching and watching agents in the workspace you like. Control Rod is the place that work is checked by a different vendor's agent, accepted the way your project's settings require, and recorded. Today `controlrod check` checks a branch from any workspace; bringing outside work in for acceptance is planned (#132).

---

## Try the blind checker in 30 seconds

Not ready to spin up the full board yet? Run Control Rod's cross-vendor blind checker standalone on **any git branch or GitHub pull request** with [`controlrod check`](docs/quickstart-check.md) or the reusable [`packages/check-action`](packages/check-action/README.md):

```sh
# 1. Build the standalone CLI once from the repo root (Go 1.24+; the checker CLI must be signed in)
go -C daemon build -o ~/.local/bin/controlrod ./cmd/controlrod

# 2. In any git repo: check this branch's diff with a checker from a different vendor family
controlrod check \
  --author-runtime claude \
  --checker codex \
  --base main --head HEAD \
  --criteria-text "1. Callback rejects missing or mismatched PKCE state.
2. No test assertions were weakened or skipped." \
  --output markdown
```

![Control Rod verifiable PR provenance receipt comparing full governed workspace receipts and standalone CLI checks.](docs/assets/readme/pr-receipt-card.svg)

Full quickstart, exit codes (`0` pass, `1` fail/inconclusive, `2` refused), GitHub Actions YAML, and offline `pnpm cr verify --receipt` walkthrough: **[docs/quickstart-check.md](docs/quickstart-check.md)**.

Already working inside Claude Code or Codex? A preview plugin adds the check as a skill, so you can ask your agent for one and it sets up the command, shows you the plan and reports the verdict unchanged: **[plugins/controlrod](plugins/controlrod/README.md)**.

---

## The evidence behind it

Control Rod's architecture—**one locked brief**, **a blind cross-vendor checker with real test evidence**, and **human passkey acceptance**—answers specific failure modes measured across published research:

![Empirical basis panel generated from docs/research/second-checker/inputs.json: a 39% average performance drop when instructions arrive across turns (Laban 2025), 16% to 2% when GPT-4 checked itself vs 38% with an outside checker on graph coloring (Stechly 2024), Claude 1.3 conceding a correct answer 98% of the time when challenged and r=0.84 correlated judge mistakes (Sharma 2023, Goel 2025), and roughly half of test-passing AI PRs that maintainers would not merge (METR 2026).](docs/assets/readme/evidence-board.svg)

![Bar chart from Stechly et al. 2024, Table 1. Graph coloring: single pass 16%, GPT-4 checks itself 2%, sound outside checker 38%. Game of 24: 5%, 3%, 36%. Blocksworld planning: 40%, 55%, 60%.](docs/assets/readme/second-checker.svg)

1. **Why briefs are locked before an agent starts:** Giving the same instructions piece by piece across turns instead of in one complete brief cut performance by an average of **39%** across 15 LLMs and six tasks ([Laban et al., 2025](https://arxiv.org/abs/2505.06120)). Improving agent role specifications alone raised ChatDev's ProgramDev success rate by **+9.4 percentage points** on the same GPT-4o model ([Cemri et al., 2025](https://arxiv.org/abs/2503.13657)).
2. **Why self-checking without external feedback breaks down:** On graph coloring, GPT-4 solved **16%** alone, **2%** when checking itself, and **38%** with a sound external checker; on Game of 24, **5% -> 3% vs. 36%**; on Blocksworld planning self-checking rose **40% -> 55%**, with the outside checker at **60%** ([Stechly et al., 2024](https://arxiv.org/abs/2402.08115), Table 1). Intrinsic self-correction also dropped GPT-4 on GSM8K from **95.5% to 89.0%** and GPT-3.5 on CommonsenseQA from **75.8% to 38.1%** ([Huang et al., 2024](https://arxiv.org/abs/2310.01798); survey: [Kamoi et al., 2024](https://arxiv.org/abs/2406.01297)).
3. **Why the checker is blind and from another vendor:** GPT-4 distinguished its own generations **73.5%** of the time, and stronger self-recognition tracked stronger self-preference ([Panickssery et al., 2024](https://arxiv.org/abs/2404.13076)). Challenged on a right answer, Claude 1.3 wrongly admitted error **98%** of the time and suggestive pushback cut LLaMA 2 accuracy by up to **27%** ([Sharma et al., 2023](https://arxiv.org/abs/2310.13548)). AI judge scores correlate strongly with overlap in mistakes (average Pearson **r = 0.84**, [Goel et al., 2025](https://arxiv.org/abs/2502.04313)).
4. **Why a human still signs off:** Maintainers of `scikit-learn`, `Sphinx`, and `pytest` reviewed **296** AI-generated pull requests from SWE-bench Verified tasks; roughly **half** of the ones that passed the tests would not have been merged even after adjusting for maintainer noise ([METR, 2026](https://metr.org/notes/2026-03-10-many-swe-bench-passing-prs-would-not-be-merged-into-main/)).

> **Honesty on what is and isn't measured yet:** The outside checker in Stechly et al. (2024) is an exact program verifier, not a second LLM, and none of these papers measures one vendor's coding CLI reviewing another vendor's code. To measure that directly in the open at $0 API spend, Control Rod includes a frozen, repeatable SWE-bench evaluation harness: **[`pnpm cr bench`](bench/cross-check/README.md)**. The harness is ready and tested offline; the first study has not been run yet, so it has no results to report. Every figure above and the script that draws the SVGs live in [`docs/research/second-checker/`](docs/research/second-checker/).

---

## The council & dynamic workflows

Seat the CLIs on your machine once on **Setup**; Control Rod shows your exact routing as both a **Block Flow Diagram** and a **Decision Matrix**:

![Your workflow in Control Rod: Claude Code plans and writes in an isolated worktree, Codex steps in as stand-in author if Claude is signed out, Codex checks Claude's work blind, and passkey gates hold release and acceptance, shown with sample data and every step signed.](docs/assets/readme/app/workflow.png)

*The workflow view, shown with sample data.*

| Seat | Vendor family | Status on `main` today |
| --- | --- | --- |
| **Claude Code** | Anthropic | **Runnable** — plans, authors in git worktrees, and checks blind |
| **Codex CLI** | OpenAI | **Runnable** — plans, authors in git worktrees, and checks blind |
| **Antigravity** | Google | **Runnable on macOS** — checks blind and writes work outside a git checkout, inside its own sandbox |
| **Grok CLI** | xAI | **Runnable on macOS and Linux** — checks blind and writes work outside a git checkout, through Control Rod's fenced bridge |
| **OpenCode** | Open models (OpenCode Zen, Z.ai, DeepSeek, Moonshot, OpenRouter...) | **Runnable on macOS and Linux** — writes work outside a git checkout, through Control Rod's fenced bridge; not yet run live with a real login |
| **Custom local or hosted endpoints** (such as oMLX) | User-named | **Planned** ([ADR 0024](docs/adr/0024-council-first.md)) |

![Three orthogonal controls per card: Workflow Pack (Playbook, Superpowers, Matt Pocock, Pocock Superpowers), Context Depth (Light vs Nuclear), and Check-In Points.](docs/assets/readme/workflow-modes.svg)

---

## Inside the control room

### 1. Subscription reserve gauges & proof of value (`/control-room`)

Arrange movable console instruments showing your **5-hour and 7-day subscription windows** (read from CLI session logs and run streams—never by reading login tokens; optional [CodexBar](https://github.com/steipete/CodexBar) integration covers 12+ external tools) alongside **Is it earning its place?** (first-pass acceptances and findings caught before your review).

![The Control Room with sample data: Claude Code and Codex 5-hour and 7-day reserve meters with pace markers above the work metrics module.](docs/assets/readme/app/control-room.png)

*The Control Room, shown with sample data.*

### 2. Inbox & passkey sign-off (`/inbox`)

Items sort **riskiest first**: security holds, lost leases, checker disputes, then gates by consequence. Signing binds the exact package revision, deliverable SHA-256 digest, and blind pre-check verdict (`Accept`, `Accept with findings`, `Return with direction`, or `Reject`).

![The Inbox with sample data, open on WP-0042 Fix OAuth PKCE state validation under the Superpowers workflow, showing SHA-256 digest binding and passkey decision buttons.](docs/assets/readme/app/inbox.png)

*The Inbox, shown with sample data.*

### 3. The Plant & guarded SCRAM (`/plant`)

Watch 1 to 40 agents across an isometric nuclear facility built to ISA-101 high-performance display rules: calm and dark when healthy, warm amber only where something waits on you. Pulling the guarded **SCRAM** switch halts scoped runs, revokes active preparation grants in the same transaction, drops the reactor's control rods, and quarantines mid-flight outputs with digests until you review them. **Presenting mode** hides spend on shared screens.

![The Plant with sample data: four ISA-101 annunciator windows over an isometric reactor core surrounded by lit discipline stations, with a warm beacon in Your office.](docs/assets/readme/app/office.png)

*The Plant, shown with sample data.*

### 4. Powerhouse second act: Capital Projects & high-consequence deliverables

Switch between **Software**, **Capital Projects**, and **Nuclear-Grade** modes on the same control spine:
- Draft, check, and sign **calculation packages, equipment datasheets, routing plans, and specifications** alongside code repositories.
- **Safety**, **Material**, and **General-service** grades enforce appropriate rigor (Safety and Material always run **Nuclear** context and require an independent qualified person beyond the originator).
- **Today** summarizes your shift brief above the fold; **Compare** lines up revisions side by side; **Snapshots** freezes repository checkpoints; and **Records** exports time-window audit bundles checkable offline with `pnpm cr verify`.

---

| --- | --- | --- | --- |
| **Cross-vendor blind check** | **On by default** (strips reasoning) | Manual copy-paste | Same vendor & context | Optional human gate |
| **Uses existing CLI sign-ins** | **Yes** ($0 API key markup) | Yes | Single vendor | Often metered SaaS |
| **5h / 7d subscription gauges** | **Token-free Control Room meters** | Blind until rate-limited | Single vendor only | Dollar estimates |
| **State transitions** | **Deterministic Rust/WASM kernel** | Unstructured shells | Click-to-apply | Drag card to Done |
| **Human authority & emergency stop** | **WebAuthn passkey + scoped SCRAM** | `Ctrl+C` (unrecorded) | Local button | Cloud account click |
| **Offline-checkable PR receipt** | **`pnpm cr receipt` + `pnpm cr verify` (`--trusted-key` pins the signer's key)** | None | None | Locked in vendor DB |
| **Per-card skill workflows** | **Playbook, Superpowers, Matt Pocock** | Manual prompts | Editor rules | Custom templates |
| **Deliverables** | **Code patches + engineering packages** | Code only | Code only | Code / tickets |
| **License & telemetry** | **Apache-2.0 · no telemetry; update checks can be turned off** | Mixed (often AGPL) | Proprietary | Source-available / SaaS |

---

## Download the app

Prefer a double-click app over running `controlrod start` from a terminal? The desktop app wraps the same local launcher, embedded PostgreSQL, and web workspace in a standalone **Control Rod** window with a Dock icon and native notifications, while reusing any instance you already started from the command line and keeping your data in `~/.controlrod`.

- **macOS (Apple Silicon or Intel):** download the `.dmg` for your Mac from the [latest release](https://github.com/FlyFission/Control-Rod/releases/latest), open it and drag **Control Rod** to Applications. Or build it from a full workspace with `node scripts/build-desktop.mjs` (output in `apps/desktop/release/`); a build made on your own Mac opens normally. If macOS blocks a downloaded copy, that release was not notarized: open **System Settings -> Privacy & Security** and press **Open Anyway** once.
- **Sign-ins and passkeys:** Control Rod reads your login shell `PATH` so signed-in agent CLIs (`claude`, `codex`, `agy`, `grok`, `opencode`) work from the app just as they do in a terminal. Use **Control Rod -> Open in Browser** (`Cmd+Shift+O`) anytime if you want to sign with a browser passkey against the same local instance.
- **Windows (x64):** download the `.exe` from the [latest release](https://github.com/FlyFission/Control-Rod/releases/latest) and run it; it installs for you only, with no administrator prompt. It is unsigned, so SmartScreen asks once: **More info -> Run anyway**. The workspace runs on Windows itself; agent runs need [WSL2](https://learn.microsoft.com/windows/wsl/install), with Control Rod installed inside it.
- **Linux (x64 or arm64):** on Debian or Ubuntu, `sudo apt install ./Control-Rod-<version>-<arch>.deb`; anywhere else, make the `.AppImage` executable and run it. Agent runs need bubblewrap and socat ([Linux setup](docs/daemon.md#linux-setup)). More in [docs/desktop.md](docs/desktop.md#installers).
- **Updates:** the app tells you when a newer release is out and opens the right download for your machine (**Check for Updates…** anytime). Installing updates in place comes with signed installers.

## Install the full workspace

Control Rod runs locally on your own account and sign-ins. Install [mise](https://mise.jdx.dev) to fetch the pinned toolchain, or bring [Node 22.12+](https://nodejs.org), [pnpm](https://pnpm.io/installation), [Go](https://go.dev/dl/) and Python 3 (the first build runs a Python check), plus [uv](https://docs.astral.sh/uv/getting-started/installation/) if you run the Python checks or the Python SDK. Sign in to [Claude Code](https://claude.com/claude-code) (its native build: `curl -fsSL https://claude.ai/install.sh | bash`), [Codex](https://github.com/openai/codex), or both, and use a non-root user account (embedded PostgreSQL refuses root). On Linux, agent runs also need bubblewrap and socat; `controlrod doctor` checks both.

```sh
git clone https://github.com/FlyFission/Control-Rod.git
cd Control-Rod
mise install node pnpm go python   # the pinned tools that run Control Rod; skip it if you already have them
eval "$(mise activate bash)"       # puts them on PATH in this terminal (zsh: mise activate zsh)
pnpm install
pnpm cr link          # installs the controlrod command (once; new terminals have it)
pnpm cr start -b      # checks your setup, builds, starts in the background and opens your browser
```

A plain `mise install` also fetches the contributor tools (Rust, cargo-deny, go-licenses, uv); you need those only to change Control Rod itself. Add the `mise activate` line to your shell's startup file so new terminals find pnpm too.

Type your name (the desktop app and `controlrod open` fill in the setup code that `pnpm cr start` printed; passkeys are optional and come later with `controlrod passkey add`), confirm your seated agents, and land on the Board. `controlrod stop` stops everything cleanly; your data stays in `~/.controlrod`. To preview the standalone interactive landing page locally, run `node scripts/serve-site.mjs` (`http://localhost:7310`).

After that:

| Command | Does |
| --- | --- |
| `controlrod` | starts it if needed and opens your session in this terminal: your cards (the ones that need you first), `/` for a new task, `s` for your shell here, `o` to open the app |
| `controlrod start` | starts it in the background and opens the app; `--foreground` keeps it in the terminal, `--no-open` skips the browser |
| `controlrod stop` / `restart` / `status` / `logs -f` / `open` | what they say; `stop` lets running work finish first |
| `controlrod update` | gets the latest version, rebuilds, and restarts it; goes back to your version if anything fails |
| `controlrod agents update` | updates Claude Code, Codex and the other agent CLIs, asking before each (the app's **Update** button does the same) |
| `controlrod doctor` | lists anything missing on this machine; `--strict` also exits 1 when agent runs cannot start yet |
| `controlrod help` | everything else |

`pnpm cr <command>` inside the folder does the same if you'd rather not install the command (`pnpm cr start` stays in that terminal).

| Surface | Windows (WSL2) | Linux | macOS |
| --- | --- | --- | --- |
| **Web workspace (`pnpm cr start`)** | Verified live | Unit tests in CI; the CI `product` job starts the app on Ubuntu and checks that it answers | Expected to work; not yet verified live |
| **Native CLI sandbox confinement** | Verified with live logins | Scripted CI ([Ubuntu 24.04 AppArmor step](docs/daemon.md#linux-setup)) | Scripted CI (`sandbox-exec`) |

Stuck? See **[docs/getting-started.md](docs/getting-started.md)** for step-by-step troubleshooting.

---

## Custody under the hood—and what Control Rod is not

Every state change is decided by pure Rust functions in [`kernel/`](kernel/) compiled to WASM. Agents never hold authority to release their own brief, accept their own patch, weaken base-branch acceptance criteria, or clear a SCRAM. Author runs launch with a native OS sandbox preflight (no unsandboxed fallback) and outbound egress filtering on by default (`CONTROLROD_EGRESS_FILTER`). Known bypass vectors are tracked in [`tests/redteam/catalog.yaml`](tests/redteam/catalog.yaml), where each entry is built toward a failing-closed test (many still pending).

**What Control Rod contacts:** it sends no telemetry. When it starts, the API asks this checkout's git origin (GitHub, for a normal clone) whether main has moved, and the daemon asks the npm registry (or `CONTROLROD_NPM_REGISTRY`) for the newest version of each agent CLI. Set `CONTROLROD_UPDATE_CHECK=0` to turn both off; `controlrod daemon --no-update-check` turns off the daemon's alone. With checks off, **Check again** in Setup and `controlrod agents check` still check when you press or run them. Through `gh`, it contacts GitHub only for what you ask for, such as listing your repositories, opening a pull request for accepted work, and reading that pull request's state. The agent CLIs you sign in to talk to their own vendors as they always do.

**The web app and the network:** in the places checked, the web app made no third-party request. It ships its own fonts and loads map tiles only if `CONTROLROD_MAP_TILE_URL` names a source. A scan of the built files for hard-coded outside URLs (`pnpm --filter @control-rod/web run check:dist`) runs in CI. A browser test with a mocked API is still run by hand. They check the app's own pages, not links inside your data. Details are in [docs/status.md](docs/status.md).

**What it is not:** Control Rod is **not** a quality assurance program, a certification, or a substitute for qualified engineering judgment. Nothing here claims compliance with any standard; if you work under 10 CFR 50 Appendix B, NQA-1, or ISO 9001, **[docs/qa-standards.md](docs/qa-standards.md)** maps how its controls line up with every gap marked plainly.

---

## Building it with us

- **Run & verify a change:** [docs/getting-started.md](docs/getting-started.md) and [CONTRIBUTING.md](CONTRIBUTING.md)
- **Day-to-day workflow:** [docs/collaboration.md](docs/collaboration.md) and the one-page agent rules in [AGENTS.md](AGENTS.md)
- **Architecture & security:** [docs/adr/](docs/adr/), [docs/threat-model.md](docs/threat-model.md), [docs/auditing.md](docs/auditing.md), and the [docs index](docs/README.md)

| Directory | Role |
| --- | --- |
| `apps/web/` | Console UI: Board, Workflow diagram, Control Room, Inbox, Plant, Snapshots, Compare, Records |
| `site/` | Standalone zero-dependency interactive landing page (`node scripts/serve-site.mjs`) |
| `services/api/` | Fastify control plane, checksum-locked Postgres migrations, passkey auth, sealed event chain, PR receipts |
| `kernel/` | Pure Rust state-decision kernel (compiled to WASM; CODEOWNERS protected) |
| `daemon/` | Go runner daemon, `controlrod check` standalone CLI, worktree & native sandbox confinement |
| `packages/check-action/` | Reusable composite GitHub Action for cross-vendor blind PR checks |
| `plugins/controlrod/` | Preview plugin for Claude Code and Codex: ask for a blind check from inside your agent session |
| `packs/` | Role baselines and digest-locked `Superpowers`, `Matt Pocock`, and `Nuclear-Grade` packs |
| `bench/cross-check/` | Repeatable $0-API-spend SWE-bench cross-vendor checking benchmark (`pnpm cr bench`); harness ready, first study not yet run |
| `spec/` | Contract-first TypeSpec definitions generating OpenAPI and JSON Schemas |

## License

Apache License 2.0. See [LICENSE](LICENSE), [NOTICE](NOTICE), and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Built by [FlyFission Consulting Group](https://flyfission.com).
