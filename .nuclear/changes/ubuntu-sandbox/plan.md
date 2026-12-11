# Ship Control Rod on Ubuntu: spec and plan v3 (final after two review rounds)

2026-12-11. Main at 7e14fcf. Reviews: v1 Codex 4/10, independent Claude 6/10; v2 Codex 6/10, independent Claude 6/10 (two rounds each, the cap). v3 takes every round-2 finding below; section 8 lists them. Measurements: draft PR #421.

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
- **26.04:** single sandboxes work everywhere. The one break is a sandbox inside a sandbox, which Control Rod does in one place today: every checker (Codex and Claude Code alike) runs inside the daemon's checker mount, and each CLI starts its own bwrap inside it for the commands it runs (`checker.go:1548`, `sandbox.go:351`). No test covered this. On 26.04 every check that runs a command would fail.
- WSL2 has no such restriction, so WSL alone would have hidden both facts.

## 3. Design

### 3.1 Sandbox: no machine-wide change (trust surface, owner yes needed before editing)

1. **The .deb keeps electron-builder's stock install and remove scripts unchanged.** No custom postinst, no AppArmor file of ours, no probe as root.
2. **Dependencies:** add `bubblewrap` and `socat` to the stock `Depends` list (append, never replace; electron-builder replaces the default list when `depends` is set, so the config spreads the default list and a test asserts the built package's fields with `dpkg-deb -f`).
3. **26.04 nesting fix, checker mount only, chosen by a live probe:**
   - At preflight the daemon tries, as the user and from its own process (so under whatever profile it really runs in): (a) a nested sandbox with the system bwrap as outer and inner. If that works (24.04 under the app, other distros, WSL), nothing changes. (b) If (a) fails, the same nested sandbox with a private copy of the system bwrap as the outer. If (b) works, the checker mount uses the copy. (c) If neither works, checks are refused before any run with the message in 3.1.4. *Implementation note:* (c) became "keep the system bubblewrap and log the reason", because a stock GitHub runner with the restriction off still cannot nest (`setting up uid map: Permission denied`) and every existing checker test passed there; refusing would have broken hosts that work today. The outer mount is unchanged; each CLI reports its own sandbox failing. No profile list is read (only root can read it); the decision is what actually works.
   - The copy: bytes taken from the package-managed `/usr/bin/bwrap` (not `PATH`), re-hashed at every daemon start and re-staged when the system binary changes (so a bubblewrap security update is picked up), stored in the daemon's own home (`~/.controlrod/`, mode 0700, not `/tmp`, which may be `noexec`), outside the stage folder the checker sees, run by a dedicated descriptor appended after the existing ones so the current descriptor numbering (`seccompFD`, verified program at fd 3) is unchanged, and closed for the payload.
   - Scope: the checker mount only. Grok and OpenCode fences stay on the system bwrap (they don't nest, and the copy would only remove Ubuntu's capability stripping from model-chosen commands). Authors are unchanged.
   - What it costs, stated plainly for the owner: on 26.04, the checker CLI process runs in the app's own profile instead of Ubuntu's `unpriv_bwrap`, so Ubuntu's extra capability stripping no longer applies to that one process. The checker mount (read-only host, seccomp that blocks Unix sockets and io_uring, new PID/IPC namespaces, before-and-after hashes) and the CLI's own sandbox for every command it runs still apply. The commands the model chooses still run under the CLI's inner sandbox.
   - Alternatives considered: no nesting (run the CLI's own sandbox off inside the mount) loses the network block for checker commands, rejected. A dedicated AppArmor profile for Control Rod's checker installed by the package needs root and owning policy files, kept as the follow-up if Ubuntu changes inheritance. Shipping no fix means no checks on 26.04, the current LTS.
4. **Terminal and AppImage users:** the preflight message and `controlrod doctor` name the failure they saw (single sandbox refused, or only nesting refused) and say "Agent runs work from the Control Rod app installed from the .deb". The blanket `/usr/bin/bwrap` profile recipe is removed from the message and from `docs/daemon.md`; nothing we print competes with Ubuntu's or an administrator's own profile.
5. Change record `.nuclear/changes/ubuntu-sandbox/` with the probe evidence from PR #421.

### 3.2 Proof in CI (trust surface: `.github/`, owner yes needed before editing)

New job `installed-linux` in `desktop-installers.yml`, after the build, on a separate disposable runner with no release credentials:

1. Assert the sysctl reads 1 (set it if the image has it off) and AppArmor is enabled. Fail if not, so the proof can't pass by testing nothing.
2. `sudo apt install ./Control-Rod-*.deb` on the stock image. Assert the package's `Depends` with `dpkg-deb -f`. No manual AppArmor step.
3. Real-sandbox proof through the installed daemon, started the way the app starts it (`"/opt/Control Rod/control-rod"` with `ELECTRON_RUN_AS_NODE=1`, `lifecycle.ts:242`), with the daemon's AppArmor label asserted (`control-rod (unconfined)`). Extend the launch qualification (pinned Claude Code and Codex, scripted provider on loopback, decoy secrets, positive and weakened controls, no login, no cost) with a hidden `controlrod checker-mount-args` entry so it runs a real **checker** for both Claude Code and Codex inside the real checker mount, and asserts: the tool ran, writes outside scratch were denied, network was denied to commands, the inner process label, and the systemd scope. Negative control: the same nested case from a plain shell on 26.04 must be refused, so the job can see the failure it guards against.
4. Launch the installed app as a non-root user under `xvfb-run` with Playwright `_electron`, a throwaway home, the `tests/e2e/fake` fixture project, `CONTROLROD_ALLOW_FAKE=1` and a `BROWSER` stub. Wait for the daemon to report ready (not just API health), sign in with a name, run Setup's practice card, accept it, and assert the receipt in the ledger. Screenshot kept as an artifact.
5. Matrix: ubuntu-24.04 and ubuntu-26.04 x64 on pull requests (26.04 is where the changed boundary lives); arm64 on releases and manual runs (`ubuntu-24.04-arm`, and 26.04 arm64 if GitHub offers the label, otherwise stated as unproven).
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

- `prepare-assets.mjs` reads all installers from the latest release using the same file-name patterns as `apps/desktop/src/main/update-check.ts` (`arm64.dmg`, `x64.dmg`, `amd64.deb`, `arm64.deb`, `x86_64.AppImage`, `arm64.AppImage`, `x64.exe`), shared in one module with a test against real built names.
- One plain, server-rendered download list with explicit labels: Mac (Apple silicon, Intel), Ubuntu (.deb x64, .deb arm64), Windows (guide). The main button picks the visitor's OS when the browser says so and falls back to the list; the list is always visible. AppImage under "Other Linux" only once it passes 3.2.8.
- Install pages: Mac (existing), Ubuntu (one `apt` line, which file for which machine, what the package adds and how to remove it), Windows (below).
- Hero wording drops "Mac app"; says what it is, names no other tool.
- Publishing order: the owner creates the release as a **draft**; the workflow builds the tag, runs the proof job, attaches every installer and `SHA256SUMS` to the draft (no `--clobber` on a published release) and checks the asset list. The owner then presses Publish, and publishing rebuilds the site with the real links. People never see a half-filled release. Changing `.github/` is covered by the owner yes in 3.2.

### 3.6 Windows (one guide)

- Steps: `wsl --install -d Ubuntu-24.04` (one restart), check `wsl --version` shows WSL2 and WSLg; inside Ubuntu, one line that picks `amd64` or `arm64` with `dpkg --print-architecture`, downloads the latest .deb and installs it with `apt`; install and sign in agents inside Ubuntu; keep repositories in the Linux home folder; open **Control Rod** from the Start menu (entry appears as "Control Rod (Ubuntu-24.04)"), or run `control-rod` in the Ubuntu terminal as the fallback.
- Opening links from inside WSL: verify `shell.openExternal` reaches the Windows browser (via `wslview`); if not, set `BROWSER` in the guide's install line.
- The .exe stays on the release for one month, labelled "Windows workspace only, agents need Ubuntu on WSL", so its count still measures interest. If nobody downloads it, it is dropped. The .exe's first run shows the guide's three steps when it can't run agents.

## 4. PRs, in order

| # | PR | Needs owner yes before editing | Size |
|---|---|---|---|
| A | Words in the app (3.4), site download list and install pages (3.5 without the workflow change) | No | S |
| B | Sandbox: deps, probe-chosen bwrap copy for the checker mount on 26.04, failure-specific messages in the daemon and `scripts/lib/doctor.mjs`, docs, change record (3.1) | Yes (`daemon/internal/runner/`, `scripts/`) | M |
| C | CI proof job, attach gating, Pages dispatch, path filter (3.2, 3.5 publish order) | Yes (`.github/`) | M |
| D | Windows guide + .exe first-run guide (3.6) | No | S |
| — | Live WSL proof (3.3) on B's artifacts; fixes as found | per fix | — |

Draft PR #421 (the probe) is closed once B carries its evidence.

Each PR: tests first, self-review, at most two Codex review rounds. One ask to the owner now (the 26.04 checker fix in 3.1.3, and permission to edit the trust surfaces in B and C), and one at the end (merge A-D, recorded per PR in `ship.md` on the reviewed state, then create the v0.3.0 draft release and publish it once its assets check out).

## 5. Release and the one-month read

- After A-D merge and the live proof passes, the owner publishes v0.3.0. The workflow builds, proves, attaches .dmg x2, .deb x2, AppImage x2, .exe and SHA256SUMS, then rebuilds the site.
- About a month later (one manual read, no timer): `download_count` per asset, reported by OS. Apply the owner's rule: drop installers nobody downloads. Counts include bots and CI, so record a baseline the day after publishing and compare.

## 6. Risks

- 3.1.3 removes Ubuntu's extra capability stripping from the checker CLI process on 26.04 (only there, only that process). Owner decision.

- A future Ubuntu or Electron change could alter profile inheritance; the CI proof on both LTS images catches it on the next release.
- Packages built on 24.04 run on 26.04 only if the bundled PostgreSQL and daemon resolve their libraries there; the 26.04 job proves it.
- WSLg look and feel (fonts, scaling, clipboard) is outside our control.

## 7. Done means

- CI on stock 24.04 and 26.04, restriction on: `apt install` of the .deb with no other step; a real Claude Code checker and a real Codex checker run inside the checker mount through the installed daemon with the expected labels and denials; the negative control is refused; a practice card is accepted through the installed app. Release attach waits on it.
- WSL2 with real logins: each advertised agent pairing has an accepted card with no workaround, or a named root cause and fix.
- Website lists all three with correct links, and rebuilds after the installers attach. No Mac-only words on the first screen elsewhere.
- One message to the owner: what to merge, the release to publish, and what stays unproven (desktop-only items in 3.3.3).


## 8. Round-2 findings taken in v3

Codex round 2 (6/10) and independent Claude round 2 (6/10) agreed on the same core issues; all are in v3:
- Profile-name detection can't work (root-only) and is the wrong signal: replaced by a live probe of what actually runs (3.1.3).
- Claude Code checkers nest too, not only Codex: section 2 corrected, CI covers both.
- The copy must not touch the Grok/OpenCode fences: scoped to the checker mount.
- Copy goes stale after security updates and `/tmp` may be `noexec`: re-hashed every start, stored in `~/.controlrod`.
- Descriptor numbering and leakage: dedicated descriptor appended last, closed for the payload, tested.
- The qualification script never built the checker mount and never ran under the app profile: new `checker-mount-args` entry, launched through the app binary, labels asserted, negative control.
- Blanket `/usr/bin/bwrap` recipe still in messages and docs: removed.
- 26.04 belongs in pull request CI: moved.
- Publish from a draft release, no `--clobber`: adopted.
- The `doctor` edit is a protected path: listed under B's owner ask.
- AppImage listed only after Electron and agent readiness pass separately; `arm64.AppImage` added to the shared name list.
- Default and passkey first-run paths both tested.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On stock Ubuntu 24.04 and 26.04 with the user-namespace restriction on, the installed .deb runs a sandboxed author and checker with no manual system step, proven by a CI job that gates the release attach; the website offers the Ubuntu and Windows downloads.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
