// Which installers the desktop build makes on each OS (scripts/build-desktop.mjs). The staged daemon
// and PostgreSQL binaries are the build machine's, so each OS and architecture builds its own.

/** electron-builder's arguments for this OS's installers. */
export function builderTargets(platform = process.platform) {
  if (platform === "darwin") return ["--mac", "dmg"];
  if (platform === "win32") return ["--win", "nsis"];
  if (platform === "linux") return ["--linux", "AppImage", "deb"];
  throw new Error(`No desktop installer for ${platform}`);
}
