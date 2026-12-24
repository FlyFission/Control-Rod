// Electron-builder configuration for Control Rod.
// macOS .dmg (ad-hoc signed, or Developer ID signed and notarized for releases), Windows NSIS installer
// (.exe, unsigned), Linux AppImage and .deb. Each is built on its own OS for that machine's architecture
// (scripts/build-desktop.mjs). Auto-update is a documented follow-up.
// Patterned on anomalyco/opencode (MIT) desktop packaging layout.

import { fileURLToPath } from "node:url";

/**
 * How the macOS app is signed, chosen from the environment so the same config serves everyone.
 *
 * - Default (contributors, local builds, pull request builds): ad-hoc signed ("-"). Skipping
 *   signing entirely (`identity: null`) leaves the Electron binary's original signature broken
 *   after electron-builder renames it, and Apple Silicon then refuses to open the app as
 *   "damaged". A build made on your own Mac is not quarantined, so it opens normally; a
 *   downloaded ad-hoc build needs the one-time "Open Anyway" in System Settings.
 * - Release builds: when `CSC_LINK` (a base64 .p12 or path) or `CSC_NAME` (a keychain identity) names
 *   a Developer ID Application certificate, electron-builder signs with it under the hardened
 *   runtime. It then notarizes and staples when `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and
 *   `APPLE_TEAM_ID` are set (or `APPLE_KEYCHAIN_PROFILE`), so a download opens with no warning.
 *   No certificate, team id or Apple ID lives in this repository.
 *
 * @param {NodeJS.ProcessEnv} env
 */
export function macSigning(env = process.env) {
  const developerId = Boolean(env.CSC_LINK || env.CSC_NAME);
  if (!developerId) return { identity: "-", hardenedRuntime: false };
  return {
    // Left unset so electron-builder takes the certificate from CSC_LINK / CSC_NAME.
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: "assets/entitlements.mac.plist",
    entitlementsInherit: "assets/entitlements.mac.plist",
  };
}

/** The build machine's architecture, the only one its staged binaries run on. */
export function hostArch(arch = process.arch) {
  return arch === "x64" ? "x64" : "arm64";
}

/** The .deb's `controlrod` terminal command (absolute: fpm maps it into the package). */
export const DEB_CLI = fileURLToPath(new URL("./linux/controlrod", import.meta.url));

/** electron-builder 26's default .deb dependencies (FpmTarget getDefaultDepends), kept when adding ours. */
export const ELECTRON_DEB_DEPENDS = ["libgtk-3-0", "libnotify4", "libnss3", "libxss1", "libxtst6", "xdg-utils", "libatspi2.0-0", "libuuid1", "libsecret-1-0"];

/** @type {import("electron-builder").Configuration} */
const config = {
  // License notices for everything bundled, generated from the packed app itself (notices.mjs).
  afterPack: async (context) => (await import("./notices.mjs")).writeNotices(context),
  appId: "com.flyfission.control-rod",
  productName: "Control Rod",
  copyright: "Copyright © FlyFission Consulting Group",
  asar: true,
  // Electron fuses (security audit 2026-12-11), flipped in the binary at package time. Kept on: runAsNode
  // (the launcher runs scripts/cr.mjs as Node) and NODE_OPTIONS, which also carries NODE_EXTRA_CA_CERTS
  // for people behind a company proxy. ASAR integrity waits for a run on a real Mac and Windows build.
  electronFuses: {
    runAsNode: true,
    enableNodeOptionsEnvironmentVariable: true,
    enableNodeCliInspectArguments: false,
    onlyLoadAppFromAsar: true,
  },
  directories: {
    output: "release",
    buildResources: "assets",
  },
  files: [
    "dist/**/*",
    "renderer/**/*",
    "assets/icon.png",
    "package.json",
  ],
  // The staged runtime (scripts/cr.mjs, services/api/dist, apps/web/dist, node_modules with
  // @embedded-postgres, and the compiled Go daemon binary) lives outside app.asar so Node and
  // PostgreSQL can execute native binaries directly.
  extraResources: [
    {
      from: "runtime",
      to: "app-runtime",
      filter: ["**/*"],
    },
    // electron-builder leaves out a node_modules folder at the top of a copied directory, so the
    // launcher's own dependencies (commander, proper-lockfile, ...) need their own entry. Without it
    // the app stops at "Cannot find package 'proper-lockfile'".
    {
      from: "runtime/node_modules",
      to: "app-runtime/node_modules",
      filter: ["**/*"],
    },
  ],
  mac: {
    category: "public.app-category.developer-tools",
    icon: "assets/icon.icns",
    target: [
      {
        target: "dmg",
        // Only the build machine's own architecture: scripts/build-desktop.mjs stages the Go daemon
        // and the embedded PostgreSQL binaries for the host, so a second arch would ship binaries
        // that cannot run on it. Build each arch on its own runner.
        arch: [hostArch()],
      },
    ],
    // Signing: see macSigning() below. Ad-hoc by default; Developer ID + notarized when the
    // release build provides a certificate.
    ...macSigning(),
    extendInfo: {
      NSAppTransportSecurity: {
        NSAllowsArbitraryLoads: false,
        NSAllowsLocalNetworking: true,
      },
    },
  },
  dmg: {
    title: "Control Rod",
    artifactName: "Control-Rod-${version}-${arch}.dmg",
    contents: [
      { x: 140, y: 180 },
      { x: 410, y: 180, type: "link", path: "/Applications" },
    ],
  },
  // Windows: a per-user NSIS installer (no administrator prompt), x64 only. The daemon and embedded
  // PostgreSQL staged by scripts/build-desktop.mjs are the Windows runner's own. Unsigned: SmartScreen
  // shows "More info > Run anyway" once. Native Windows opens the workspace; agent runs need WSL2
  // (scripts/lib/doctor.mjs says so on first run).
  win: {
    icon: "assets/icon.ico",
    target: [{ target: "nsis", arch: ["x64"] }],
    artifactName: "Control-Rod-${version}-${arch}.${ext}",
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: "Control Rod",
    // Work and settings live under the user's home (~/.controlrod), never in the install folder.
    deleteAppDataOnUninstall: false,
  },
  // Linux: AppImage (any distribution, no install) and .deb (Debian, Ubuntu), for the build machine's
  // architecture. Agent runs need bubblewrap and socat, which the .deb depends on.
  linux: {
    executableName: "control-rod",
    icon: "assets/icon.png",
    category: "Development",
    synopsis: "A council of AI coding agents on your own machine",
    maintainer: "FlyFission <264728857+FlyFission@users.noreply.github.com>",
    target: [
      { target: "AppImage", arch: [hostArch()] },
      { target: "deb", arch: [hostArch()] },
    ],
    artifactName: "Control-Rod-${version}-${arch}.${ext}",
  },
  deb: {
    // Setting `depends` replaces electron-builder's own list, so its default for deb
    // (app-builder-lib FpmTarget getDefaultDepends) is repeated here, then the agent sandbox's two
    // programs. Ubuntu 26.04's renamed t64 libraries provide these names. Electron also loads ALSA's
    // libasound.so.2 at start, which that list leaves out: a minimal Ubuntu (WSL, servers, containers)
    // lacks it and the app and the `controlrod` command fail to start. Its package was renamed in
    // Ubuntu 24.04 (libasound2t64), so both names are accepted.
    depends: [...ELECTRON_DEB_DEPENDS, "libasound2t64 | libasound2", "bubblewrap", "socat"],
    recommends: [],
    // The `controlrod` terminal command, run through the app (linux/controlrod).
    fpm: [`${DEB_CLI}=/usr/bin/controlrod`],
  },
  appImage: {
    compression: "gzip",
  },
  // Follow-up (auto-update): enable `publish: [{ provider: "github" }]` and wire
  // `electron-updater` once release signing and notarization are in place.
  publish: null,
};

export default config;
