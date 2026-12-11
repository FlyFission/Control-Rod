# Ship Control Rod on Ubuntu: spec and plan v2

2026-12-11. Main at 7e14fcf. v1 was reviewed blind by Codex (4/10) and an independent Claude (6/10); triage in the PR thread. The reviewers' central question was then measured on stock Ubuntu 24.04 and 26.04 (draft PR #421). This version is built on those measurements.

## 1. Goal and promise

A person on Ubuntu 24.04 or 26.04 LTS (x64 or arm64) installs Control Rod with one `apt` line, opens it from the app menu, signs in their agents, and runs a card to an accepted change with no other system setup. A Windows person gets the same through Ubuntu on WSL2, from one guide.

Owner decisions already made: full desktop app, not a terminal-only cut. Offer Mac, Ubuntu and Windows on the website. A month after the next release, read per-file download counts and drop any installer nobody downloads. Mac and Ubuntu get full support. Windows runs agents through WSL2.

Out of scope: a native Windows agent sandbox, other distros' packages, Snap/Flatpak, auto-update, Linux/Windows code signing, the native-Windows window over WSL (W2, deferred until Windows downloads justify it).

## 2. What the measurements showed

Restriction forced on (`kernel.apparmor_restrict_unprivileged_userns=1`), program under the AppArmor profile the .deb already installs for the app (`flags=(unconfined) { userns, }`):

| Case | 24.04 | 26.04 |
|---|---|---|
| bwrap from a plain shell | refused | allowed (Ubuntu ships `bwrap-userns-restrict`) |
| bwrap started by the app (directly, two processes down, after setsid) | allowed | allowed |
| /usr/bin/bwrap inside /usr/bin/bwrap, started by the app | allowed | **refused**: the outer bwrap moves to Ubuntu's `bwrap` profile and its children to `unpriv_bwrap`, which strips the capabilities the inner one needs |
| outer bwrap is a copy at another path, inner is either | allowed | allowed: the copy has no profile attached, so it stays in the app's profile |

What this means:
- **24.04:** no machine-wide change is needed. Anything the app starts can sandbox. The manual AppArmor step is needed only when someone runs the engine from a terminal outside the app.
- **26.04:** single sandboxes work everywhere. The one break is a sandbox inside a sandbox, which Control Rod does in one place today: a Codex checker runs inside the daemon's checker mount, and Codex starts its own bwrap inside it (`docs/daemon.md`, checker mount paragraph). No test covered this. It would fail every Codex check on 26.04.
- WSL2 has no such restriction, so WSL alone would have hidden both facts.

## 3. Design

### 3.1 Sandbox: no machine-wide change (trust surface, owner yes needed before editing)

1. **The .deb keeps electron-builder's stock install and remove scripts unchanged.** No custom postinst, no AppArmor file of ours, no probe as root.
2. **Dependencies:** add `bubblewrap` and `socat` to the stock `Depends` list (append, never replace; electron-builder replaces the default list when `depends` is set, so the config spreads the default list and a test asserts the built package's fields with `dpkg-deb -f`).
3. **26.04 nesting fix, in the daemon:** when the daemon builds the checker mount (`checker_mount_linux.go:34`) and the Grok/OpenCode process fence (`grok_fence_linux.go:51`), it uses a private copy of the system's bwrap instead of `/usr/bin/bwrap`: copied once into its existing per-user stage folder (`/tmp/controlrod-runtimes-<uid>`, mode 0700, already read-only inside every sandbox), hashed and run by descriptor the same way staged agent CLIs are. The copy is the same program; only the path differs, so Ubuntu's `bwrap` profile does not attach and the run stays in the app's own profile, which already grants user namespaces. Used only when the system bwrap has an AppArmor profile attached (`/sys/kernel/security/apparmor` lists `bwrap`), so 24.04, other distros and WSL are unchanged.
   - Why this is acceptable: the app's profile is the standard one Ubuntu documents for Electron apps; it already lets the app and everything it starts create user namespaces. The copy does not widen anything for other programs on the machine.
   - Alternative if the owner prefers: run Codex's checker with its own sandbox off inside the daemon's mount (no nesting). Rejected as default because Codex's sandbox is what blocks network for the commands it runs.
4. **Terminal and AppImage users:** the daemon's preflight message and `controlrod doctor` say, in plain words, "Agent runs need the Control Rod app from the .deb, or this one-time step", followed by the existing narrow profile commands, copyable. The preflight probe also tries a nested sandbox, so the 26.04 break is reported before a run, not during it.
5. Change record `.nuclear/changes/ubuntu-sandbox/` with the probe evidence from PR #421.

### 3.2 Proof in CI (trust surface: `.github/`, owner yes needed before editing)

New job `installed-linux` in `desktop-installers.yml`, after the build, on a separate disposable runner with no release credentials:

1. Assert the sysctl reads 1 (set it if the image has it off) and AppArmor is enabled. Fail if not, so the proof can't pass by testing nothing.
2. `sudo apt install ./Control-Rod-*.deb` on the stock image. Assert the package's `Depends` with `dpkg-deb -f`. No manual AppArmor step.
3. Run the existing launch qualification (`spikes/runtime-confinement/launch_qualification.py`: pinned Claude Code and Codex, scripted provider on loopback, decoy secrets, positive and weakened controls, no login, no cost) against the **installed** daemon, started under the app's profile the way the app starts it. This is the real-sandbox proof; it covers author launches and, with a new case, a Codex checker inside the checker mount (the 26.04 nesting case).
4. Launch the installed app as a non-root user under `xvfb-run` with Playwright `_electron`, a throwaway home, the `tests/e2e/fake` fixture project, `CONTROLROD_ALLOW_FAKE=1` and a `BROWSER` stub. Wait for the daemon to report ready (not just API health), sign in with a name, run Setup's practice card, accept it, and assert the receipt in the ledger. Screenshot kept as an artifact.
5. Matrix: ubuntu-24.04 x64 on pull requests; ubuntu-24.04 and ubuntu-26.04 on x64 and arm64 on releases and manual runs.
6. The `attach` job depends on this job, so a release can't get installers that failed it.
7. Pull request path filter widened to what ships inside the app (web, API, daemon, launcher scripts, lockfile), not only `apps/desktop/**`.
8. AppImage: tested in its own clean job (no .deb installed), launched directly with FUSE, reported but not gating. It stays off the website's main button until it passes.

### 3.3 Live proof with real agents

1. **Ubuntu in WSL2** on a Windows PC with agents signed in: install the PR's .deb, open from the Start menu through WSLg, run real cards: Claude authors + Codex checks; Codex authors + Claude checks; Grok as checker (first live Grok-on-Linux run); OpenCode if signed in. Antigravity is macOS-only in Control Rod today and is not part of this.
2. Record per card: selected and actual author and checker, any fallback, whether it reached the accept step without help, time, and every human action. A failure gets a root cause and a fix; only the failed card is re-run.
3. **Native Ubuntu desktop:** not available to us today. The CI VMs above are native Ubuntu kernels with AppArmor on, which covers the sandbox. Desktop-only items (app menu launch on GNOME/Wayland, double-click install from the file manager) stay listed as unproven until someone runs them on a real desktop.
4. Cost: a handful of short cards on existing subscriptions. No API spend.

### 3.4 Words in the app (no trust surface except `scripts/`)

- `SignIn.tsx`: platform-neutral passkey words ("your device asks for your fingerprint, face, PIN or security key"), "filled in from this computer", and setup-code help that names where the code is on this platform. Covers every Touch ID string in the file, not only lines 239-281.
- Setup: when the engine can't sandbox, show the one actionable fix from 3.1.4 instead of a generic not-ready state.
- `docs/desktop.md:26`: say the .deb installs the app's own AppArmor profile and depends on bubblewrap and socat; agent requirements linked separately.

### 3.5 Website (no trust surface)

- `prepare-assets.mjs` reads all installers from the latest release using the same file-name patterns as `apps/desktop/src/main/update-check.ts` (`arm64.dmg`, `x64.dmg`, `amd64.deb`, `arm64.deb`, `x86_64.AppImage`, `x64.exe`), shared in one module with a test against real built names.
- One plain, server-rendered download list with explicit labels: Mac (Apple silicon, Intel), Ubuntu (.deb x64, .deb arm64), Windows (guide). The main button picks the visitor's OS when the browser says so and falls back to the list; the list is always visible. AppImage under "Other Linux" only once it passes 3.2.8.
- Install pages: Mac (existing), Ubuntu (one `apt` line, which file for which machine, what the package adds and how to remove it), Windows (below).
- Hero wording drops "Mac app"; says what it is, names no other tool.
- Publishing order (fixes the race the reviewers found): the installers attach after all builds pass, then the attach job dispatches the Pages workflow, so the site rebuilds with the real links. Changing `.github/` is covered by the owner yes in 3.2.

### 3.6 Windows (one guide)

- Steps: `wsl --install -d Ubuntu-24.04` (one restart), check `wsl --version` shows WSL2 and WSLg; inside Ubuntu, one line that picks `amd64` or `arm64` with `dpkg --print-architecture`, downloads the latest .deb and installs it with `apt`; install and sign in agents inside Ubuntu; keep repositories in the Linux home folder; open **Control Rod** from the Start menu (entry appears as "Control Rod (Ubuntu-24.04)"), or run `control-rod` in the Ubuntu terminal as the fallback.
- Opening links from inside WSL: verify `shell.openExternal` reaches the Windows browser (via `wslview`); if not, set `BROWSER` in the guide's install line.
- The .exe stays on the release for one month, labelled "Windows workspace only, agents need Ubuntu on WSL", so its count still measures interest. If nobody downloads it, it is dropped. The .exe's first run shows the guide's three steps when it can't run agents.

## 4. PRs, in order

| # | PR | Needs owner yes before editing | Size |
|---|---|---|---|
| A | Words in the app + Setup fix message (3.4), site download list and install pages (3.5 without the workflow change) | No (`scripts/lib/doctor.mjs` part: yes) | S |
| B | Sandbox: deps, private bwrap copy for nesting on 26.04, nested preflight, change record (3.1) | Yes (`daemon/internal/runner/`) | M |
| C | CI proof job, attach gating, Pages dispatch, path filter (3.2, 3.5 publish order) | Yes (`.github/`) | M |
| D | Windows guide + .exe first-run guide (3.6) | No | S |
| — | Live WSL proof (3.3) on B's artifacts; fixes as found | per fix | — |

Draft PR #421 (the probe) is closed once B carries its evidence.

Each PR: tests first, self-review, at most two Codex review rounds. One ask to the owner now (the trust-surface edits in B and C, so work can start), and one at the end (merge A-D and publish v0.3.0).

## 5. Release and the one-month read

- After A-D merge and the live proof passes, the owner publishes v0.3.0. The workflow builds, proves, attaches .dmg x2, .deb x2, AppImage x2, .exe and SHA256SUMS, then rebuilds the site.
- About a month later (one manual read, no timer): `download_count` per asset, reported by OS. Apply the owner's rule: drop installers nobody downloads. Counts include bots and CI, so record a baseline the day after publishing and compare.

## 6. Risks

- The private bwrap copy is a new path the daemon executes; it is staged, hashed and run by descriptor like the agent CLIs, and only used where Ubuntu attaches its own profile. Owner decision.
- A future Ubuntu or Electron change could alter profile inheritance; the CI proof on both LTS images catches it on the next release.
- Packages built on 24.04 run on 26.04 only if the bundled PostgreSQL and daemon resolve their libraries there; the 26.04 job proves it.
- WSLg look and feel (fonts, scaling, clipboard) is outside our control.

## 7. Done means

- CI on stock 24.04 and 26.04 (x64 and arm64), restriction on: `apt install` of the .deb with no other step, launch qualification passes against the installed daemon including a Codex checker, and a practice card is accepted through the installed app. Release attach waits on it.
- WSL2 with real logins: each advertised agent pairing has an accepted card with no workaround, or a named root cause and fix.
- Website lists all three with correct links, and rebuilds after the installers attach. No Mac-only words on the first screen elsewhere.
- One message to the owner: what to merge, the release to publish, and what stays unproven (desktop-only items in 3.3.3).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On stock Ubuntu 24.04 and 26.04 with the user-namespace restriction on, the installed .deb runs a sandboxed author and checker with no manual system step, proven by a CI job that gates the release attach; the website offers the Ubuntu and Windows downloads.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
