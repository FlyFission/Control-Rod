# Control Rod Desktop App

Control Rod ships an Electron desktop shell (`apps/desktop/`) around the existing `controlrod` launcher (`scripts/cr.mjs`) and local control plane (`services/api/` + embedded PostgreSQL + Go run daemon), keeping the CLI (`controlrod start` / `pnpm cr start`) working unchanged.

## Why Electron (and which pattern we followed)

- **Studied:** `BloopAI/vibe-kanban` (Apache-2.0, Tauri v2) and `anomalyco/opencode` (MIT, migrated from Tauri to Electron with `electron-builder`), plus Tauri v2 sidecar docs and `sindresorhus/fix-path` (MIT) for macOS GUI `PATH` resolution.
- **Why Electron fits Control Rod's stack:**
  - `vibe-kanban` uses Tauri because its backend server (`crates/server`) is written in Rust and linked in-process.
  - Control Rod's launcher (`scripts/cr.mjs`) and control plane (`services/api/dist/server.js` + `embedded-postgres`) are Node.js 22 ESM. Tauri has no Node runtime, so a double-click Tauri `.dmg` would still need a bundled Node sidecar per platform (~90 MB) plus Rust/WebKitGTK workspace isolation from `Cargo.toml`'s strict lints (`unsafe_code = "forbid"`, `deny.toml`).
  - Electron embeds Node 22 (`ELECTRON_RUN_AS_NODE=1`), lets `apps/desktop/` import `scripts/lib/instance.mjs` directly with zero duplication of lockfile or PostgreSQL cleanup logic, and follows `anomalyco/opencode`'s proven TypeScript/Electron packaging layout.

## Lifecycle & macOS GUI `PATH`

- **Single instance & reuse:** `app.requestSingleInstanceLock()` focuses the existing window on a second launch. Before spawning anything, `DesktopLifecycle` calls `findRunning()` from `scripts/lib/instance.mjs` and reuses any Control Rod already started from a terminal (leaving it running when the desktop window quits).
- **Agent CLI discovery:** `apps/desktop/src/main/shell-env.ts` probes the user's login shell (`$SHELL -ilc`) with a bounded timeout and merges common CLI paths (`~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/share/mise/shims`) so `claude`, `codex`, `agy`, `grok`, and `opencode` work with the user's own sign-ins even when launched from Finder/Dock.
- **Clean shutdown:** Quitting an owned instance calls `stopLauncher()` from `scripts/lib/instance.mjs`, draining the Go daemon first and then stopping the API and embedded PostgreSQL cleanly, with `freeOrphanedSegments()` as a macOS System V shared-memory safety net.
- **Native notifications:** `apps/web/src/lib/useAttentionSignals.ts` routes "needs you" arrivals through `window.controlrodDesktop.notify(...)` when running in the desktop app, focusing the window and opening `/inbox` on click.

## Installers

The usual way in is one line, on a Mac or on Ubuntu/Debian (Windows: inside Ubuntu on WSL):

```sh
curl -fsSL https://flyfission.github.io/Control-Rod/install.sh | sh
```

[`scripts/install.sh`](../scripts/install.sh) picks the newest release that has this machine's installer, checks it against the release's `SHA256SUMS`, and installs it. On a Mac the app goes to `/Applications` (or `~/Applications`) without the quarantine flag a browser download gets, so there is no Open Anyway step, and `~/.local/bin/controlrod` runs the app's own launcher, as the `.deb`'s `/usr/bin/controlrod` does. On Ubuntu it runs `apt-get install` on the `.deb`. `controlrod update` in an installed app runs the same installer again; `CONTROLROD_VERSION=v0.3.0` picks a release and `CONTROLROD_CHECK=1` only compares versions. CI installs every built `.dmg` and `.deb` this way, including on a bare Ubuntu container, before a release gets them.

| OS | Installer | Architectures | Notes |
| --- | --- | --- | --- |
| macOS | `.dmg` | Apple Silicon, Intel | Ad-hoc signed unless the release has the signing secrets below |
| Windows | `.exe` (NSIS, installs for the current user, no administrator prompt) | x64 | Unsigned: SmartScreen asks once (**More info -> Run anyway**). The workspace runs natively; agent runs need WSL2 (`wsl --install`, then install Control Rod inside it), and Setup and `controlrod doctor` say so |
| Linux | `.AppImage` and `.deb` | x64, arm64 | `.deb` (Ubuntu 24.04 and 26.04): `sudo apt install ./Control-Rod-*.deb` brings bubblewrap and socat, which agent sandboxes use, and installs the app's own AppArmor profile, under which the app can start those sandboxes. AppImage: `chmod +x`, then run it; if it reports FUSE missing, install `libfuse2t64` (Ubuntu 24.04) or use the `.deb`. Agent runs need the [Linux setup](daemon.md#linux-setup) |

Each installer is built on its own OS for that machine's architecture, because the staged Go daemon and embedded PostgreSQL binaries are the build machine's. Work and settings live in `~/.controlrod` on every OS and are kept when the app is uninstalled.

## Building locally

```sh
pnpm install --frozen-lockfile
node scripts/build-desktop.mjs
```

It builds this OS's installers (`scripts/lib/desktop-targets.mjs`): a `.dmg` on macOS, an `.exe` on Windows, an AppImage and a `.deb` on Linux, written to `apps/desktop/release/`. The `.dmg` is ad-hoc signed. A build made on your own Mac is not quarantined, so it opens normally; a copy downloaded from elsewhere needs **System Settings -> Privacy & Security -> Open Anyway** once. To run the shell from source instead, fetch Electron's binary once with `node apps/desktop/node_modules/electron/install.js` (pnpm skips its install script), then `pnpm --filter @control-rod/desktop dev`. Use `node scripts/build-desktop.mjs --stage-only` on Linux or macOS to verify runtime staging without running `electron-builder`.

## Updates

Once per launch (packaged app only, never on a timer) and from **Check for Updates…** (the app menu on macOS, the Window menu on Windows and Linux), the app reads the latest GitHub release with one unauthenticated request that carries nothing about you (`apps/desktop/src/main/update-check.ts`). When a newer version is out it shows a quiet notification; pressing it offers **Download**, which opens the installer for this machine (the `.dmg` for your Mac's chip, the `.exe`, or the AppImage or `.deb` you installed from). Install it over the current app: your work and settings in `~/.controlrod` stay. Set `CONTROLROD_UPDATE_CHECK=0` to turn the check off.

## License notices

Every packed app carries `licenses/` in its resources (`Control Rod.app/Contents/Resources/licenses/` on macOS): Control Rod's `LICENSE`, `NOTICE` and `THIRD_PARTY_NOTICES.md`, and `THIRD-PARTY-LICENSES.txt`, generated when the app is packed from what is actually inside it: every npm package in the staged runtime and every Go module built into the daemon (`go version -m`), each with its version, license and the license and notice files it ships. electron-builder's `afterPack` hook writes it (`apps/desktop/notices.mjs`), before the app is signed. Electron and Chromium ship their own license files in the app.

## Install check

`node apps/desktop/verify-installer.mjs <installers>` proves each installer before it ships, on the OS it installs on. A `.dmg` is mounted read-only and its app's signature checked (`codesign --verify --deep --strict`); an AppImage is unpacked with its own `--appimage-extract`; a `.deb` is unpacked with `dpkg-deb` as dpkg would install it; an `.exe` is installed silently into a scratch folder and then uninstalled. Each time it checks the bundled runtime and license notices, then runs the bundled launcher under the app's own Electron (as the app runs it) and the bundled daemon. It writes `SHA256SUMS` beside the files. The `desktop-installers` workflow runs it on every build before anything is uploaded, and a release gets `SHA256SUMS` for all its installers.

## Signed releases

`macSigning()` in `apps/desktop/electron-builder.config.mjs` signs ad-hoc unless a Developer ID certificate is given, so nobody needs an Apple account to build. When `CSC_LINK` (a base64 `.p12`) or `CSC_NAME` (a keychain identity) is set, the app is signed with that certificate under the hardened runtime (`assets/entitlements.mac.plist`). When `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` (or `APPLE_KEYCHAIN_PROFILE`) are also set, electron-builder notarizes and staples it, and a downloaded copy opens with no warning.

The `desktop-installers` workflow builds the `.dmg` on an Apple Silicon and an Intel Mac, the `.exe` on Windows, and the AppImage and `.deb` on x64 and arm64 Linux. On a pull request that touches the desktop build they are kept as run artifacts (the `.dmg` ad-hoc signed). When a GitHub release is published, they are built from the release tag and attached to the release; the `.dmg` is signed and notarized if the repository has these Actions secrets:

| Secret | What it holds |
| --- | --- |
| `MAC_CERT_P12_BASE64` | The Developer ID Application certificate and its private key, exported from Keychain Access as `.p12`, then `base64 -i cert.p12` |
| `MAC_CERT_PASSWORD` | The password chosen during that export |
| `APPLE_ID` | The Apple Account email of a member of the developer team |
| `APPLE_APP_SPECIFIC_PASSWORD` | An app-specific password for that account (account.apple.com, Sign-In and Security) |
| `APPLE_TEAM_ID` | The team's 10-character id (developer.apple.com, Membership details) |

Without them, the release still gets an ad-hoc signed `.dmg`. Nothing account-specific is stored in the repository.

## Documented follow-ups

1. **macOS in-app passkey entitlements:** now that releases can be Developer ID signed, evaluate Apple's AuthenticationServices/WebAuthn entitlements for in-window Touch ID passkeys; until then, **Control Rod -> Open in Browser** (`Cmd+Shift+O`) opens the same local instance in Safari/Chrome.
2. **Windows signing and arm64:** the `.exe` is unsigned and x64 only. Signing (Azure Trusted Signing or a code-signing certificate) removes the SmartScreen prompt; Windows on Arm runs the x64 build under emulation.
3. **Install updates in place:** the app already tells you when a newer release is out (see "Updates"); installing it for you (`electron-updater`) waits for signed installers, so an update can be verified as ours.
