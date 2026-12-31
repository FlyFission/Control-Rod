# Control Rod

**Your AI shouldn’t grade its own homework.**

One agent builds. Another checks. You decide.

Turn a GitHub issue or a one-line task into an independently reviewed draft pull request using the coding agents you already pay for. By default, a different provider’s agent reviews the change and test results without seeing the builder’s explanation. Accepted changes have receipts you can seal with a passkey and verify offline.

[![CI](https://github.com/FlyFission/Control-Rod/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/FlyFission/Control-Rod/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-0a8b99)](LICENSE)
[![Status: pre-alpha](https://img.shields.io/badge/status-pre--alpha-ffb020)](docs/status.md)
[![Telemetry: none](https://img.shields.io/badge/telemetry-none-22f59e)](docs/threat-model.md)

**[Download for Mac, Ubuntu and Windows (WSL)](https://flyfission.github.io/Control-Rod/download/)** · [Check an existing branch](docs/quickstart-check.md) · [Website](https://flyfission.github.io/Control-Rod/) · [What works today](docs/status.md)

![A 30-second tour of Control Rod with sample data: the board where cards move on their own, a card opened to show what it needs, the workflow view where you pick which agent writes and which checks, the Inbox where you sign off, the Control Room with subscription gauges, and the Plant view with its SCRAM switch.](docs/assets/readme/tour.gif)

*A short tour, shown with sample data.*

Control Rod is a free, open-source app for your own computer. It drives the coding agents you already sign in to, on the subscriptions you already pay for. Control Rod stores its workspace and records on your machine. Your agents still send relevant task and code context to their own providers.

- **A council of agents.** Seat the agents you already use, from Anthropic, OpenAI, Google, xAI and open models, and mix them freely.
- **A second opinion from another company.** The checker receives the task, change and test evidence, without the author’s own notes.
- **You choose where you step in.** Sign every step, only the final accept, or let routine work through. One SCRAM press stops Control Rod’s managed runs. Your own shells keep running.
- **Proof that builds itself.** Seal the accepted change’s record with a passkey, then verify it offline. Verify the seal key separately if you need signer identity.

---

## Already have a branch?

Run [`controlrod check`](docs/quickstart-check.md) from the repository to review the diff against your criteria. You can use it without starting the Board or a database.

## Start in three steps

These steps use the published installer. The [source checkout](#install-from-source) can include newer Chat features.

1. **Install** with one line in a terminal, on a Mac or Ubuntu 24.04/26.04:

   ```sh
   curl -fsSL https://flyfission.github.io/Control-Rod/install.sh | sh
   ```

   It picks the build for your computer, checks it, installs the app and the `controlrod` command. Run it again any time to update. On **Windows 11**, run `wsl --install -d Ubuntu-24.04` in PowerShell first, then paste the line in the Ubuntu window. Guides: [Mac](https://flyfission.github.io/Control-Rod/docs/install/), [Ubuntu](https://flyfission.github.io/Control-Rod/docs/install-ubuntu/), [Windows](https://flyfission.github.io/Control-Rod/docs/install-windows/), or [download the files](https://flyfission.github.io/Control-Rod/download/).
2. **Sign in two or more agents** from different companies: Claude Code, Codex, Antigravity, Grok or OpenCode. Setup shows which ones it found.
3. **Type a task** on the Board, such as "fix the login redirect loop". The card goes from plan to build to blind check to accepted. Turn on **Stop for me** on a column to approve each change yourself.

More: [your first card](https://flyfission.github.io/Control-Rod/docs/first-card/) · [install from source](#install-from-source)

---

## How a card moves

| | Step | What happens |
| --- | --- | --- |
| 1 | **You write the task** | One line is enough. It becomes a locked brief before any agent starts. |
| 2 | **One agent builds** | In its own copy of your repo, inside a sandbox. |
| 3 | **Another agent checks, blind** | From a different company by default. It gets the task, the diff and the test results. The author's notes and transcript stay out. |
| 4 | **It's accepted** | On a new install, routine work that passes is accepted on its own. You can have it wait for you. A GitHub repo gets a draft pull request; a local repo or folder gets the change written back. |

Amber on the board means a card needs you. Everything else keeps moving.

![The Control Rod Board with sample data: cards move from Ready through Agent working, Being checked, Needs a reviewer, and Ready to accept to Accepted, with amber reserved for cards waiting on you.](docs/assets/readme/app/board.png)

*The Board, shown with sample data.*

---

## What's inside

Everything below is on `main`. The download catches up with the next release.

### The council

Seat the agents on your machine once in **Setup**. Pick who writes and who checks at the top of each board column. If an author is signed out or out of usage, the next agent in your lineup takes over, and the card says so in plain words: *"Claude Code wrote this because Codex needs an update."*

| Agent | Company | What it does today |
| --- | --- | --- |
| **Claude Code** | Anthropic | Plans, builds in your repo, checks blind |
| **Codex** | OpenAI | Plans, builds in your repo, checks blind |
| **Antigravity** | Google | Checks blind, and builds in a scratch folder (macOS) |
| **Grok** | xAI | Checks blind, and builds in your repo when you pick it (macOS, Linux) |
| **OpenCode** | Open models | Builds in your repo when you pick it (Linux; [macOS is being fixed](https://github.com/FlyFission/Control-Rod/issues/505)) |

When an agent has a new version, press **Update** in Setup (or **Update all**). Control Rod waits until the agent is between runs, then it's ready at once. From the terminal: `controlrod agents update`.

![Your workflow in Control Rod: Claude Code plans and writes in an isolated worktree, Codex steps in as stand-in author if Claude is signed out, Codex checks Claude's work blind, and signing gates hold release and acceptance, shown with sample data.](docs/assets/readme/app/workflow.png)

*The workflow view, shown with sample data.*

### Any folder is a project

- **A GitHub repo.** Accepted work opens a pull request.
- **A local Git repo.** Accepted work lands as a commit on your branch, and your unsaved edits stay untouched.
- **A plain folder.** Accepted work is written back into the folder, with Undo.
- **Put on GitHub** later with one press. Private by default, and every commit is checked for secrets first.

### Terminals

Every card has a live terminal beside it. Switch between the agent's **Run** (told in plain sentences) and a real **Shell** in the card's own copy of the repo.

- A control strip with the agent, its state and one main action.
- Alarms only when something needs you, each with its one fix: the agent asked a question, a run ended without a result, usage is nearly used up.
- Command marks show the last command's exit code and let you copy its output.
- **Resume** picks up an agent's last session in one press, for each agent you have installed.
- The **Terminals** page lists every open shell. Open one full window, or start a shell in any of your repos.

![A card's terminal with sample data: Claude Code paused with an alarm asking which PostgreSQL version to pin, with Answer and Acknowledge buttons, an alert that usage is nearly used up, and a shell below.](docs/assets/readme/terminal.png)

*A card's terminal, shown with sample data.*

### Proof that builds itself

Recording happens on its own, with no extra steps while you code.

- **Receipts.** Export a receipt for any accepted change: who built it, who checked it and how it was accepted. Seal the record with a passkey and the receipt can be verified offline with `pnpm cr verify`, from a copy of this repo.
- **Commits that name their agents.** Accepted work ends with trailers such as `Control-Rod-Author: claude` and `Control-Rod-Check: pass by codex`.
- **Flight recorder.** Every card run goes into a hash-chained log on your machine.
- **AI bill of materials.** `controlrod aibom` lists the agents, models and instruction files behind your work.
- **Audit export.** `controlrod audit export` writes the record for a time window as files a reviewer can open.
- **Quiet notes.** New packages and hidden characters in a change get one line in the run log before merge.

### You choose where you step in

A new install starts on **Light**: routine work that passes its check is accepted on its own, and a GitHub repo gets a draft pull request for you to merge. Press **Stop for me** on a column to approve each change, or add a passkey and choose **Balanced** (you approve each accept) or **Everything**. Safety work and restricted data always wait for you. Approve with a press, or turn on signing with a passkey (Touch ID, Windows Hello) or a hardware security key from the terminal (`controlrod sign`). **SCRAM** stops every run with one press. Shells you open yourself keep running.

![The Inbox with sample data: one fix is ready to accept, with an Open and decide button, above a short list of what changed since you last looked.](docs/assets/readme/app/inbox.png)

*The Inbox, shown with sample data.*

### A team on one machine

Give the machine an HTTPS address (`controlrod team https://…`), invite people, and give each one a role: Contributor, Reviewer or Administrator. Every signature names one person and one key. Guide: [docs/team.md](docs/team.md).

### Control Room and Plant

The **Control Room** shows how much is left of your 5-hour and 7-day usage windows, for agents that report them. The **Plant** draws your agents at work across a nuclear facility: calm when healthy, amber where something waits on you.

![The Control Room with sample data: what is happening right now and what waits on you, above the 5-hour and 7-day usage left for Claude Code and Codex.](docs/assets/readme/app/control-room.png)

*The Control Room, shown with sample data.*

---

## Check any branch with one command

Run the blind check on its own, on any git branch or pull request, with [`controlrod check`](docs/quickstart-check.md) or the [GitHub Action](packages/check-action/README.md):

```sh
# names the agent that wrote the branch; Control Rod picks a checker from another company
controlrod check \
  --author-runtime claude \
  --base main --head HEAD \
  --criteria-text "1. Callback rejects missing or mismatched PKCE state.
2. No test assertions were weakened or skipped." \
  --output markdown
```

The command comes with the app. To build only this command, run `go -C daemon build -o ~/.local/bin/controlrod ./cmd/controlrod` from the repo (Go 1.24+). Exit codes, Actions YAML and offline receipt checks: [docs/quickstart-check.md](docs/quickstart-check.md). Inside Claude Code, Codex, or Cursor, the preview [plugin and rule](plugins/controlrod/README.md) adds the check directly to your agent session.

---

## Why a separate check

Published studies show where a single agent slips, and Control Rod is built around each one.

![Empirical basis panel generated from docs/research/second-checker/inputs.json: a 39% average performance drop when instructions arrive across turns (Laban 2025), 16% to 2% when GPT-4 checked itself vs 38% with an outside checker on graph coloring (Stechly 2024), Claude 1.3 conceding a correct answer 98% of the time when challenged and r=0.84 correlated judge mistakes (Sharma 2023, Goel 2025), and roughly half of test-passing AI PRs that maintainers would not merge (METR 2026).](docs/assets/readme/evidence-board.svg)

<details>
<summary><b>The figures and their sources</b></summary>

1. **One locked brief.** Giving the same instructions piece by piece across turns instead of in one brief cut performance by an average of **39%** across 15 LLMs and six tasks ([Laban et al., 2025](https://arxiv.org/abs/2505.06120)). Better role specifications alone raised ChatDev's ProgramDev success by **+9.4 points** on the same GPT-4o model ([Cemri et al., 2025](https://arxiv.org/abs/2503.13657)).
2. **An outside checker.** On graph coloring, GPT-4 solved **16%** alone, **2%** when checking itself, and **38%** with a sound outside checker; on Game of 24, **5%**, **3%** and **36%**; on Blocksworld, **40%**, **55%** and **60%** ([Stechly et al., 2024](https://arxiv.org/abs/2402.08115), Table 1). Intrinsic self-correction moved GPT-4 on GSM8K from **95.5% to 89.0%** and GPT-3.5 on CommonsenseQA from **75.8% to 38.1%** ([Huang et al., 2024](https://arxiv.org/abs/2310.01798); survey: [Kamoi et al., 2024](https://arxiv.org/abs/2406.01297)).
3. **Blind, and from another company.** GPT-4 recognized its own writing **73.5%** of the time, and stronger self-recognition tracked stronger self-preference ([Panickssery et al., 2024](https://arxiv.org/abs/2404.13076)). Challenged on a right answer, Claude 1.3 wrongly admitted error **98%** of the time, and suggestive pushback cut LLaMA 2 accuracy by up to **27%** ([Sharma et al., 2023](https://arxiv.org/abs/2310.13548)). AI judge scores track overlap in mistakes (average Pearson **r = 0.84**, [Goel et al., 2025](https://arxiv.org/abs/2502.04313)).
4. **A person signs.** Maintainers of `scikit-learn`, `Sphinx` and `pytest` reviewed **296** AI-written pull requests from SWE-bench Verified; roughly **half** of those that passed the tests would not have been merged ([METR, 2026](https://metr.org/notes/2026-03-10-many-swe-bench-passing-prs-would-not-be-merged-into-main/)).

The outside checker in Stechly et al. is an exact program verifier. To measure one vendor's coding agent checking another's directly, Control Rod ships a repeatable SWE-bench harness, [`pnpm cr bench`](bench/cross-check/README.md); its first study is next. Every figure and the script that draws the charts live in [docs/research/second-checker/](docs/research/second-checker/).

</details>

---

## Install from source

You need [Node 22](https://nodejs.org) at the version in `package.json` (`controlrod doctor` names it), [pnpm](https://pnpm.io/installation), [Go](https://go.dev/dl/) and Python 3 (or [mise](https://mise.jdx.dev), which fetches them all), a non-root user account, and at least one agent signed in. On Linux, agent runs also use bubblewrap and socat.

```sh
git clone https://github.com/FlyFission/Control-Rod.git
cd Control-Rod
mise install node pnpm go python && eval "$(mise activate bash)"   # skip if you have the tools
pnpm install
pnpm cr link          # installs the controlrod command
pnpm cr start -b      # checks your setup, builds, starts and opens your browser
```

Type your name and confirm your agents. A fresh browser session can open [Chat](docs/chat-pilot.md) when an assistant is ready. Choose **Code** for the Board. From a Chat answer, **Open in Code** prepares text for you to edit before you add a card. Your data stays in `~/.controlrod`. Step-by-step help: [docs/getting-started.md](docs/getting-started.md).

| Command | Does |
| --- | --- |
| `controlrod` | starts it if needed and opens your session in this terminal: your cards, `/` for a new task, `s` for your shell, `o` for the app |
| `controlrod start` / `stop` / `restart` / `status` / `open` | runs the app; `stop` lets running work finish first |
| `controlrod "fix the login typo"` | adds a card for the repo you are in |
| `controlrod cards` | lists your cards |
| `controlrod update` | gets the newest version and restarts it if it was running (from source it rebuilds, and goes back if anything fails) |
| `controlrod agents update` | updates every agent command line you have |
| `controlrod doctor` | lists anything missing on this machine |
| `controlrod help` | everything else |

---

## Built to keep your work yours

- **On your machine.** The app, the database and the records live in `~/.controlrod`. It sends no telemetry.
- **Agents in a sandbox.** The commands an agent runs are held in an operating-system sandbox. An outbound filter adds a second layer for author runs and checks ([how it works](docs/daemon.md#egress-filter)). Shells you open run as you.
- **A referee no agent can talk past.** Every state change is decided by a small Rust kernel compiled to WebAssembly. An agent can't accept its own work, weaken the criteria, or clear a SCRAM.
- **What it contacts.** At start it asks GitHub for a newer version, and the npm registry for newer agent versions; `CONTROLROD_UPDATE_CHECK=0` turns both off. Before a run it installs your project's locked dependencies from their registries. It uses `git` and `gh` for your repositories, such as fetching main or opening a pull request. Your agents talk to their own companies as they always do.

For teams that work under a QA program, [docs/qa-standards.md](docs/qa-standards.md) maps Control Rod's controls to NQA-1, ISO 9001 and 10 CFR 50 Appendix B, gaps included. The [threat model](docs/threat-model.md) and [red-team catalog](tests/redteam/catalog.yaml) are open too.

---

## Build it with us

- **Run and change it:** [docs/getting-started.md](docs/getting-started.md) and [CONTRIBUTING.md](CONTRIBUTING.md)
- **How we work:** [docs/collaboration.md](docs/collaboration.md) and the one-page rules in [AGENTS.md](AGENTS.md)
- **Design and security:** [docs/adr/](docs/adr/), [docs/threat-model.md](docs/threat-model.md), [docs/auditing.md](docs/auditing.md), [governance/](governance/README.md) and the [docs index](docs/README.md)

<details>
<summary><b>Where things are in the repo</b></summary>

| Directory | Role |
| --- | --- |
| `apps/web/` | The app: Board, Terminals, Inbox, Workflow, Control Room, Plant, Records |
| `apps/desktop/` | The desktop app for Mac, Ubuntu and Windows |
| `services/api/` | Control plane: API, Postgres migrations, sign-in, sealed event chain, receipts |
| `kernel/` | Rust decision kernel, compiled to WebAssembly |
| `daemon/` | Go run daemon, `controlrod check`, sandboxes, flight recorder |
| `governance/` | The governance control catalog and its checks |
| `packages/check-action/` | GitHub Action for blind pull request checks |
| `plugins/controlrod/` | Preview plugin for Claude Code and Codex |
| `packs/` | Agent roles and the Superpowers, Matt Pocock and Nuclear-grade workflow packs |
| `bench/cross-check/` | The cross-vendor checking benchmark (`pnpm cr bench`) |
| `site/` | The website |
| `spec/` | TypeSpec contracts that generate the API types |

</details>

## License

Apache License 2.0. See [LICENSE](LICENSE), [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Agent names and logos belong to their owners. Control Rod is an independent project.

Built by [FlyFission Consulting Group](https://flyfission.com).
