# Getting started

How to run Control Rod on your machine and how to check that your change did not break it. For what exists and what does not, read [status.md](status.md) first.

## Prerequisites

The toolchain is pinned in [`mise.toml`](../mise.toml). The easiest route is [mise](https://mise.jdx.dev), and CI uses the same pins. To run Control Rod you need only Node, pnpm, Go and Python: `mise install node pnpm go python` fetches those. A plain `mise install` fetches every pinned tool, the contributor ones too (Rust, cargo-deny, go-licenses, uv). mise puts the tools on `PATH` only in a shell where it is active: run `eval "$(mise activate bash)"` (or `zsh`) in this terminal, and add that line to your shell's startup file for new ones. Without it, `pnpm install` fails with `pnpm: command not found`, or runs a different pnpm. Once linked, the `controlrod` command finds mise's pinned Node on its own, and `controlrod update` asks mise for a newer pin before it stops anything.

| Tool | Version | Used for |
| --- | --- | --- |
| Node | 22 | API, web app, tooling |
| pnpm | 10.28.0 | workspace and scripts |
| Rust | 1.97.0 | kernel (and its WASM binding) |
| Go | 1.24.7 | run daemon |
| Python | 3.13 | The web build runs a Python check, so the first start needs `python3` |
| uv | 0.11.32 | Optional for running Control Rod; required for the Python SDK and repository checks |

Optional, for real agent runs: [Claude Code](https://claude.com/claude-code) signed in (agents run on your own subscription) and Codex (so pre-checks have an independent runtime). Install Claude Code's native build (`curl -fsSL https://claude.ai/install.sh | bash`). The daemon pins each agent program by its digest, so it refuses a launcher script it cannot identify. In an npm install it finds the native program npm's install step put in place; a pnpm install, or an npm install made with `--ignore-scripts`, has none, and `controlrod doctor` and Setup say to install the native build. On Linux, agent runs also need bubblewrap and socat, and Ubuntu 24.04 needs one AppArmor step: see [Linux setup](daemon.md#linux-setup). `controlrod doctor --strict` exits 1 until agent runs can start. Without Codex, a pre-check waits until you sign a written override with your passkey; `pnpm cr doctor` explains this.

The embedded database refuses to run as root, so use an ordinary user account.

If `pnpm cr doctor` reports that the database cannot start, it means the bundled PostgreSQL could not load its libraries. `pnpm-workspace.yaml` allows the install step that creates them (`onlyBuiltDependencies`); an install done before that was added can lack them, and `rm -rf node_modules && pnpm install` fixes it. Otherwise set `CONTROLROD_DATABASE_URL` to your own PostgreSQL 17 superuser connection, as `doctor` shows.

## Run it

```sh
mise install node pnpm go python   # the pinned tools that run it, unless you already have them
eval "$(mise activate bash)"       # puts them on PATH in this terminal (zsh: mise activate zsh)
pnpm install --frozen-lockfile
pnpm cr link       # installs the controlrod command in ~/.local/bin (once; new terminals have it)
pnpm cr start -b   # checks, builds, starts in the background and opens the app
```

`pnpm cr link` writes a small script to `~/.local/bin/controlrod` that runs this checkout's `scripts/cr.mjs`. If that folder is not on your `PATH`, it adds one line to your shell's startup file (`~/.zshrc`, `~/.bashrc` or `~/.bash_profile`) and says so; open a new terminal afterwards. It never replaces a `controlrod` it did not write; `CONTROLROD_BIN_DIR` picks another folder, and `pnpm cr unlink` removes it. Every `controlrod <command>` is also `pnpm cr <command>` inside the checkout.

### Choose where to start

In a fresh source install, the browser can open **Chat** when an assistant is ready. Ask a question there, or choose **Code** to work on the Board. If you start in Chat, **Open in Code** on a completed answer copies your question into a draft. Review the text, project, repository and agents before you press **Add card**. Cancel discards the draft.

If the work is already on a branch, [run a standalone check](quickstart-check.md) without starting the app.

### A practice run first

Setup and the board's first-run guide offer **Try a practice run**. It makes a practice project with a tiny sample program in `~/.controlrod/practice` and adds one card. Two fixed scripts built into Control Rod plan the card, do the work and check it, so you can watch the whole loop in a few minutes with no agent account. You release the plan and accept the work yourself, as on real work: with passkeys off (the default) each is a press, and with passkeys on your passkey signs it. No model runs, nothing leaves the computer, no repository is touched and no pull request is opened. Every practice card is labelled Practice.

### Updating

`controlrod update` checks GitHub, and if `main` has moved on it stops a running Control Rod (running work finishes first), sets any edits you made to Control Rod's own files aside with `git stash`, moves to the new version, installs and builds it, and starts it again the way it was running. If the install or the build fails, it goes back to the version you had and rebuilds that. Your records in `~/.controlrod` are never touched. `controlrod update --check` only lists what is new. It updates the `main` branch only; on another branch it says so and stops.

When it starts, Control Rod checks for updates on its own: the API asks this checkout's git origin whether `main` has moved (the notice in Setup), and the daemon asks the npm registry, or `CONTROLROD_NPM_REGISTRY`, for the newest version of each agent CLI. Set `CONTROLROD_UPDATE_CHECK=0` (or `off`, `false`, `no`) before `controlrod start` to turn both off. `controlrod daemon --no-update-check` turns off the daemon's alone. With the checks off, **Check again** in Setup, `controlrod update --check` and `controlrod agents check` still check when you ask.

**Agent updates.** When an agent CLI has a newer version, the top right of the app lists it with an **Update** button (and **Update all** for two or more). Press it and Control Rod updates the agent for you with the updater that fits how it was installed: npm for npm's global copy, Homebrew for a Homebrew copy, or the agent's own updater (`claude update`, `codex update`, `grok update`, `opencode upgrade`). It waits until running cards finish and holds new ones until it is done, then checks the new build at once, so it is ready for work without `controlrod doctor`. Only an administrator can press it, and the request names agents only: Control Rod picks each command from a fixed list. When it cannot update a copy (Antigravity, or npm that needs administrator rights), the result says what to run instead. `controlrod agents update` does the same from a terminal.

### Adding cards from a terminal

`controlrod card add "Fix the login typo" --project Sandbox` adds a card the way the board's quick add does: the project's lane, and for a project with a repository a worktree and branch of its own. `controlrod cards` lists every card and the column it is in (`--project` narrows it). Neither needs the browser or a passkey. They use a token Control Rod writes to `~/.controlrod/cli.token` each time it starts. That token is the owner's key for this terminal: `controlrod open` uses it to sign in as you, and with passkeys off (the default) a signed-in owner can accept work with a press. Give it only to programs you trust as much as yourself, and keep agents you run by hand in a terminal away from it. Runs that Control Rod starts never see it, because the Control Rod home is hidden from them (see [threat-model.md](threat-model.md#passkeys-off-the-first-person-and-sign-in)).

### Starting work from a repo

**Repo folders.** Tell Control Rod which folders hold your git repositories. In Setup, open **Repo folders**, add a folder such as `~/dev/repos`, and save. Saving is a press, not a passkey. Or, from a terminal on this machine, run `controlrod folders add ~/dev/repos` (`controlrod folders` lists them, `controlrod folders remove` takes one away). A folder on an external drive works, and so does a folder that is a link to one. Agents only work inside the folders you name here and inside your home folder, and never inside hidden folders or system folders. If a drive is not plugged in, its folder shows as unavailable until it is back. If a project points at a folder that is gone, Setup offers to repoint it, and `controlrod doctor` warns about it.

**Where the passkey is asked.** The passkey is for approval and for changing what counts as approval: signing in, accepting (and accepting with findings), the independence override, reconciling an unknown run, person verification, choosing what needs your passkey (for one project, or the default for every project), autonomy level, policy and declassification, adding or enrolling a person or passkey, qualifications and delegations, revoking a passkey, SCRAM review and restart, sealing the chain, runtime pins, daemon keys and creating an organization. Everything else is a press by you while signed in: making, updating, repointing or archiving a project, Repo folders, binding a repository, budgets, suspending or removing a member, and revoking a delegation. A press that would set a signing policy, autonomy or who approves, or that lowers a project's data lane, is refused unless a passkey signs it. An agent on this Mac holds no session, so it cannot take a press.

**The default signing settings.** In Setup, under **What needs your passkey**, choose Light, Balanced or Everything once and sign it with your passkey. Every project with no settings of its own follows it, except Nuclear-grade projects, which sign every step. It applies only to routine work, as a project's own settings do, and it stops applying if the passkey that signed it is revoked. Until you sign one, software projects made while passkeys are off follow Light: routine cards start and finish on their own.

**The prompt.** The board has a prompt at the top. Pick a repo with the chip on its left (it remembers the last one), type the task and press Enter. The card gets its own worktree and branch, and the author agent starts when the project's signing setting lets it start on its own. Shift+Enter adds a line. Pasting several lines adds one card for each. The first task in a repo that has no project yet makes the project for you with one press, then goes on. A project with no settings of its own follows your default signing settings (Setup, under What needs your passkey); until you have signed one, every step on it asks for your passkey. Press `/` to jump to the prompt. Press Esc to leave it, so the single-key shortcuts (J, K, N, C) work again.

**From a terminal.** Inside a repo, `controlrod "fix the login typo"` adds the task as a card in that repo's project. It needs more than one word, so a mistyped command never adds a card. If the repo has no project yet, it says so and points you to the board, because only the board can make one.

### Running it in the background

`controlrod start` checks the machine and stops with what to fix if something is missing (`controlrod doctor` shows the full list), builds in front of you, then runs Control Rod detached, opens the app in your browser and returns. `controlrod start --foreground` keeps it in the terminal instead (`Ctrl+C` stops it), and `--no-open` skips the browser; `pnpm cr start` inside the checkout is a terminal start too. Its output goes to `~/.controlrod/logs/controlrod.log` (`controlrod logs -f`). `controlrod stop` stops it from any terminal, the same way as `Ctrl+C`: running work finishes and is saved first, and `controlrod stop --now` skips that wait. `controlrod status` says whether it runs, where, and which version.

### When the database will not start

The control plane prints what PostgreSQL said and the likely fix. On macOS, the most common cause is shared memory: macOS has only 32 System V shared memory segments in all, and a PostgreSQL that is killed outright leaves its segment behind. When they run out, PostgreSQL fails with `could not create shared memory segment: No space left on device`, which has nothing to do with disk space. When the Mac is close to that limit, `controlrod start` frees the segments that are certainly left behind (your own, PostgreSQL's 56-byte size, nothing attached, the process that made them gone) and says how many. `controlrod doctor` lists them at any time, and `controlrod doctor --fix` frees them. Restarting the Mac also clears them.

Open <http://localhost:7300> (or open the desktop app, or run `controlrod open`). The first screen is **Set up Control Rod**. Passkeys are off by default, so you type your name, press **Start**, and you are in. There is no password and no passkey to create. The setup code Control Rod made when it started (a one-time code like `AB12-CD34-EF56-7890`, there so nobody else who can reach the port can set it up first) is filled in for you by the desktop app and by `controlrod open`; if you open the page yourself, the screen asks for it. Find it in the terminal where Control Rod started, or run `cat ~/.controlrod/setup-code` (in `$CONTROLROD_HOME/setup-code` if you moved the folder). A link of the form `http://localhost:7300/#setup=<code>` fills it in too (add `&name=Your%20Name` to fill in the name), and the code is removed from the address as soon as the page loads.

You can add a passkey whenever you like for extra protection: run `controlrod passkey add`. A passkey works with Touch ID, Windows Hello, a phone, or a USB security key, whichever your browser offers.

**Sign from the terminal with a security key.** A FIDO2 security key (a YubiKey, for example) can sign every step a passkey signs, from a terminal on macOS, Windows or Linux, with OpenSSH 8.2 or newer. Make an SSH key on it once with `ssh-keygen -t ed25519-sk -O verify-required` (use `ecdsa-sk` if the key has no ed25519), then run `controlrod key add`. When a step asks for your signature, the page shows a line at the bottom: run `controlrod sign`, enter the key's PIN and touch it, and the page finishes the step. This also works from the desktop app's window. `controlrod key list` shows your keys; revoke one in Setup like a passkey. Safety and Material work still needs an attested passkey. Steps that need one (choosing what needs your passkey, sealing the record, settling a lost run, overriding a held pre-check) refuse until you have added one, and say so. Set `CONTROLROD_PASSKEYS=on` to ask for passkeys everywhere: the first person then types their name and the setup code and your Mac asks for Touch ID (or your Mac password) once to create the passkey (the desktop app's window cannot do that, so its first-run screen has one button, **Finish setup in your browser**), and anyone who is signed in without a passkey is signed out until they add one. Without a passkey, whoever can read `setup-code` or `cli.token` in Control Rod's folder on this Mac can set up or sign in as the owner (see [threat-model.md](threat-model.md)). A sign-in lasts 90 days from your last use (each use pushes it out; **Sign out everywhere** ends every session of yours). Your data lives in `~/.controlrod` unless you set `CONTROLROD_HOME`; use a separate home for experiments so you never touch real records:

```sh
export CONTROLROD_HOME="$HOME/.controlrod-dev"
```

To work on the web app with Vite (`pnpm --filter @control-rod/web dev`, served at `http://localhost:5173`), start the API with `CONTROLROD_DEV=1 pnpm cr start` (no script sets it for you; `NODE_ENV` does not turn it on). Only then does the server accept that page's writes and passkeys; a normal start refuses them, so another local web server on that port cannot act as the app. The app's own pages carry a strict Content-Security-Policy (scripts from Control Rod only, no framing, no embedded objects).

Useful environment variables: `CONTROLROD_PASSKEYS` (`on` asks for passkeys again, off by default), `CONTROLROD_PORT` (default 7300), `CONTROLROD_PG_PORT` (the bundled PostgreSQL's port, see below), `CONTROLROD_DATABASE_URL` (use your own Postgres instead of the embedded one), `CONTROLROD_WORKSPACE_ROOT` (a folder of git repositories to start with, `~/projects` by default; it seeds the Repo folders list below, which can name more places, including a drive outside your home folder), `CONTROLROD_EGRESS_FILTER` (outbound egress filtering for runs on real agent CLIs is **on by default**; set `0` or `false` to disable), `CONTROLROD_GUIDED_PREPARATION=1` and `CONTROLROD_PREPARED_RELEASE=1` (turn on guided preparation and prepared release, both off by default). The step-by-step owner run is in [owner-pilot.md](owner-pilot.md).

Map tiles are off by default, so a map in an output draws only its vector shapes and the web app contacts no outside host. To show a base map, set `CONTROLROD_MAP_TILE_URL` to a tile URL template with `{z}`, `{x}` and `{y}` (and optionally `{s}` as the first part of the host, which needs at least two more labels, so `{s}.tiles.example` passes and `{s}.com` does not), for example one you host yourself. It must start with `https://`, or `http://localhost` or `http://127.0.0.1`. Setting it makes browsers that open Control Rod request map tiles from that host, and the page's content security policy allows images from it and no other outside host. An invalid value is ignored with a warning in the server's output.

The project form lists the local clones it finds in that workspace folder. For a repository somewhere else in your home folder, type its folder, or the folder that holds it, and choose **Look here**.

**The bundled database's port.** A new install puts PostgreSQL on the web port plus 10000 (17300 by default), so moving the web app to a nearby port, such as `CONTROLROD_PORT=7301` when 7300 is busy, never collides with it. The port is written to `pg.port` in the Control Rod home and kept from then on, so scripts and pass files that name it keep working. An install made before `pg.port` existed used 7301 and keeps it. If the web app is then moved to 7301, the database moves to 17301 and the log says so; its data is unchanged, because PostgreSQL is only told its port when it starts. `CONTROLROD_PG_PORT` picks the port yourself.

**Agents run for real.** `pnpm cr start` also starts the daemon, which launches Claude Code or Codex processes under your login, inside the sandbox policy recorded for the run ([ADR 0021](adr/0021-native-cli-sandboxes.md)). If you only want the API and web app, see the pilot guide for starting the API alone.

## Dev container and Codespaces

**For contributors only.** This is a place to build and test Control Rod's code, not the way to try it. To use Control Rod, install it on your own machine as above.

`.devcontainer/` describes an Ubuntu 24.04 environment with Node 22, pnpm, Go, Python, uv and Rust at the pinned versions. Open the repository in GitHub Codespaces, or in VS Code with the Dev Containers extension (**Reopen in Container**). Setup installs dependencies and builds everything (a few minutes on first build); then run `pnpm cr start`.

- In VS Code the app is at <http://localhost:7300> through port forwarding, same as on your own machine.
- In Codespaces the app is at a forwarded `https://<name>-7300.app.github.dev` address. `pnpm cr start` detects Codespaces and sets the passkey origin to match. A passkey is bound to the address it was created on, so one made in a Codespace does not work anywhere else, and the data goes when the Codespace is deleted. Treat it as a place to build and test, not to keep real records.
- Agent runs need Claude Code signed in inside the container (`curl -fsSL https://claude.ai/install.sh | bash`, then `claude`). The agent sandbox is bubblewrap, and a container often stops bubblewrap from creating the user namespace it needs. `pnpm cr doctor` tests this and says so; when it fails, the preflight refuses agent runs with the reason. Expect the container to be fine for the web app, the API, and all the tests, and use a Linux machine, a Mac or WSL2 for real agent runs.
- The configuration was checked by running its setup script on a fresh clone as a non-root user and starting the app with Codespaces-style variables. No CI job builds the container, and no full build of it has been recorded yet, so report anything that breaks.

## Make Control Rod a required check

Control Rod posts a commit status named `control-rod/sign-off` on the pull request head GitHub reports, which is the commit Control Rod published after acceptance, not an earlier capture commit. Success means a stored passkey acceptance and that GitHub still has that published commit as the head. A later push, local or on GitHub, is pending on the new commit. A reject or a return is a failure. Work in progress or a pre-check stays pending.

The token is a fine-grained GitHub personal access token with **Commit statuses** only. Put it in `~/.controlrod/github-status.token` and keep that file readable only by you (`chmod 600`). The API reads the file when it posts. It is not an environment variable, and a variable whose name contains `TOKEN` is stripped before an agent runs. Control Rod does not edit your repository's workflows. In the repository's branch protection, require the status `control-rod/sign-off`.

## Check your change

These mirror the CI jobs in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml). Run the ones for the area you touched.

| Area | Commands |
| --- | --- |
| TypeScript (API, web, spec) | `pnpm --filter @control-rod/spec run build && git diff --exit-code -- spec/generated`, then `pnpm -r run typecheck` and `pnpm -r run test` |
| Rust (kernel) | `cargo fmt --all --check`, `cargo clippy --all-targets --locked -- -D warnings`, `cargo test --locked` |
| Go (daemon) | In `daemon/`: `gofmt -l .` (must print nothing), `go vet ./...`, `go test ./...` |
| Python (SDK) | In `sdk/python/`: `uv sync --locked`, `uv run ruff check .`, `uv run ruff format --check .`, `uv run pytest -q` |
| Web app, end to end (live) | `pnpm -C apps/web exec playwright test -c playwright.live.config.ts --project=chromium --trace off`: the real control plane, database and daemon (fake runtime) driven in a browser, with break-it and persona passes. See [apps/web/e2e/live/README.md](../apps/web/e2e/live/README.md); `tools/break-loop/loop.sh` runs the fix loop over it. Not yet in CI |
| Web app, no third-party requests | Built files: `pnpm --filter @control-rod/web run check:dist` (builds, then scans the built files; runs in the CI `typescript` job, and the source-mode check runs in the `gates` job). Browser: `pnpm -C apps/web exec playwright test e2e/no-third-party.spec.ts --project=chromium --reporter=list`, Chromium only, mocked API. By hand, not in CI |
| Licences | `node tools/license-gate.mjs` |
| Lifecycle model | `bash models/generate.sh` when you change `models/` or the kernel's lifecycle; see [`models/README.md`](../models/README.md). The trace replays run in the Rust and TypeScript suites above |
| Change records (owner decisions) | `python3 tools/check_owner_decisions.py`; see [collaboration.md](collaboration.md#recording-owner-decisions). Runs in the CI `gates` job |
| Instruction checks | `python3 tools/instruction_checks/run.py --list`, then a case with `--out <dir>` when you change `AGENTS.md` or a daemon prompt. Runs the real CLI on your login, so never in CI |
| Agent guide | `python3 tools/check_agents_map.py` when you change `AGENTS.md` or `CLAUDE.md` (runs in the CI `gates` job). If the guide must grow, re-record its budget with `--record` in the same change |
| Change records | `uv run --with pyyaml python tools/check_redteam.py`, and validate your record with `tools/ng.py` from the pinned [nuclear-grade-context-engineering](https://github.com/FlyFission/nuclear-grade-context-engineering) checkout (CI shows the exact command) |

The API tests use a real PostgreSQL 17 and nothing is mocked; [test-database.md](test-database.md) explains how the harness finds or builds one. Run them through `pnpm --filter @control-rod/api test`, not by calling `vitest` directly.

Two API tests (`command-boundary` SEC-01 and SEC-03) fail when the test database uses trust authentication. See [status.md](status.md#known-failures-and-rough-edges) before you chase them.

## Generated code

`spec/` is the source of truth. Never hand-edit anything under `spec/generated/`. After changing a `.tsp` file, run `pnpm spec` and commit the regenerated output; CI fails if regeneration shows drift.

## Where to look next

- [AGENTS.md](../AGENTS.md): the rules for any agent or person working here.
- [docs/README.md](README.md): index of decisions, specs and guides.
- [collaboration.md](collaboration.md): how work is tracked, reviewed and merged.
- [threat-model.md](threat-model.md): what Control Rod defends against and what it cannot.
