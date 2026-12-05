// Electron-builder configuration for Control Rod.
// macOS .dmg first (ad-hoc signed, or Developer ID signed and notarized for releases); Windows, Linux, signing, notarization, and auto-update
// are structured here as config additions / documented follow-ups (no redesign needed).
// Patterned on anomalyco/opencode (MIT) desktop packaging layout.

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

/** @type {import("electron-builder").Configuration} */
const config = {
  // License notices for everything bundled, generated from the packed app itself (notices.mjs).
  afterPack: async (context) => (await import("./notices.mjs")).writeNotices(context),
  appId: "com.flyfission.control-rod",
  productName: "Control Rod",
  copyright: "Copyright © FlyFission Consulting Group",
  asar: true,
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
        arch: [process.arch === "x64" ? "x64" : "arm64"],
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
  // Follow-up (Windows): flip CI target to `--win nsis` and stage the Windows Go daemon +
  // @embedded-postgres/windows-x64 in scripts/build-desktop.mjs.
  win: {
    icon: "assets/icon.ico",
    target: ["nsis"],
    artifactName: "Control-Rod-${version}-${arch}.${ext}",
  },
  // Follow-up (Linux): flip CI target to `--linux AppImage deb` and stage the Linux Go daemon +
  // @embedded-postgres/linux-* in scripts/build-desktop.mjs.
  linux: {
    executableName: "control-rod",
    icon: "assets/icon.png",
    category: "Development",
    target: ["AppImage", "deb"],
    artifactName: "Control-Rod-${version}-${arch}.${ext}",
  },
  appImage: {
    compression: "gzip",
  },
  // Follow-up (auto-update): enable `publish: [{ provider: "github" }]` and wire
  // `electron-updater` once release signing and notarization are in place.
  publish: null,
};

export default config;
