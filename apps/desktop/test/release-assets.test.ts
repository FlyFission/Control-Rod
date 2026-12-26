import { describe, expect, it } from "vitest";
// The website's download list and this app's update check must agree on installer names.
// @ts-expect-error plain .mjs module without types
import { INSTALLERS, pickInstallers } from "../../../site/release-assets.mjs";
import { pickInstaller, type Machine } from "../src/main/update-check.js";

// File names as electron-builder writes them for version 0.3.0 (deb uses amd64, AppImage x86_64).
const names = [
  "Control-Rod-0.3.0-arm64.dmg",
  "Control-Rod-0.3.0-x64.dmg",
  "Control-Rod-0.3.0-amd64.deb",
  "Control-Rod-0.3.0-arm64.deb",
  "Control-Rod-0.3.0-x86_64.AppImage",
  "Control-Rod-0.3.0-arm64.AppImage",
  "Control-Rod-0.3.0-x64.exe",
  "SHA256SUMS",
];
const assets = names.map((name) => ({ name, browser_download_url: `https://example.test/${name}` }));

describe("release installer names", () => {
  it("finds every installer and the checksums for the website", () => {
    const picked = pickInstallers(assets) as Record<string, string | null>;
    for (const i of INSTALLERS as { id: string }[]) expect(picked[i.id], i.id).toMatch(/^https:\/\/example\.test\//);
    expect(picked.sums).toBe("https://example.test/SHA256SUMS");
    expect(new Set(Object.values(picked)).size).toBe(names.length);
  });

  it("matches the file the desktop update check picks for each machine", () => {
    const site = pickInstallers(assets) as Record<string, string>;
    const cases: [Machine, string][] = [
      [{ platform: "darwin", arch: "arm64", appImage: false }, site.macArm64!],
      [{ platform: "darwin", arch: "x64", appImage: false }, site.macX64!],
      [{ platform: "linux", arch: "x64", appImage: false }, site.debAmd64!],
      [{ platform: "linux", arch: "arm64", appImage: false }, site.debArm64!],
      [{ platform: "linux", arch: "x64", appImage: true }, site.appImageX64!],
      [{ platform: "linux", arch: "arm64", appImage: true }, site.appImageArm64!],
      [{ platform: "win32", arch: "x64", appImage: false }, site.winX64!],
    ];
    for (const [machine, url] of cases) expect(pickInstaller(assets, machine)?.browser_download_url).toBe(url);
  });
});
