/**
 * The installer files a Control Rod release carries, by the names scripts/build-desktop.mjs and
 * apps/desktop/electron-builder.config.mjs give them. The desktop app's update check
 * (apps/desktop/src/main/update-check.ts) picks from the same names; a test keeps the two in step.
 */
export const INSTALLERS = [
  { id: "macArm64", os: "mac", label: "Mac with Apple silicon", file: ".dmg", pattern: /-arm64\.dmg$/ },
  { id: "macX64", os: "mac", label: "Intel Mac", file: ".dmg", pattern: /-x64\.dmg$/ },
  { id: "debAmd64", os: "linux", label: "Ubuntu, x64", file: ".deb", pattern: /-amd64\.deb$/ },
  { id: "debArm64", os: "linux", label: "Ubuntu, Arm", file: ".deb", pattern: /-arm64\.deb$/ },
  { id: "appImageX64", os: "linux", label: "Other Linux, x64", file: "AppImage", pattern: /-x86_64\.AppImage$/ },
  { id: "appImageArm64", os: "linux", label: "Other Linux, Arm", file: "AppImage", pattern: /-arm64\.AppImage$/ },
  { id: "winX64", os: "windows", label: "Windows workspace, x64", file: ".exe", pattern: /-x64\.exe$/ },
];

/** Maps each installer id to its download URL in this release's assets, or null when it is missing. */
export function pickInstallers(assets = []) {
  const out = {};
  for (const i of INSTALLERS) out[i.id] = assets.find((a) => i.pattern.test(a.name))?.browser_download_url ?? null;
  out.sums = assets.find((a) => a.name === "SHA256SUMS")?.browser_download_url ?? null;
  return out;
}
