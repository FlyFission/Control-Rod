import { describe, expect, it } from "vitest";
import { checkForUpdate, isNewer, offerFor, pickInstaller, RELEASES_API, updateCheckEnabled, type LatestRelease, type Machine } from "./update-check.js";

const names = [
  "Control-Rod-0.3.0-arm64.dmg",
  "Control-Rod-0.3.0-x64.dmg",
  "Control-Rod-0.3.0-x64.exe",
  "Control-Rod-0.3.0-x86_64.AppImage",
  "Control-Rod-0.3.0-arm64.AppImage",
  "Control-Rod-0.3.0-amd64.deb",
  "Control-Rod-0.3.0-arm64.deb",
  "SHA256SUMS",
];
const release: LatestRelease = {
  tag_name: "v0.3.0",
  html_url: "https://github.com/FlyFission/Control-Rod/releases/tag/v0.3.0",
  assets: names.map((name) => ({ name, browser_download_url: `https://example.test/${name}` })),
};
const m = (platform: NodeJS.Platform, arch: string, appImage = false): Machine => ({ platform, arch, appImage });

describe("update check", () => {
  it("compares release versions, ignoring anything that is not one", () => {
    expect(isNewer("v0.3.0", "0.2.0")).toBe(true);
    expect(isNewer("v0.10.0", "0.9.9")).toBe(true);
    expect(isNewer("v0.2.0", "0.2.0")).toBe(false);
    expect(isNewer("v0.1.9", "0.2.0")).toBe(false);
    expect(isNewer("nightly", "0.2.0")).toBe(false);
    expect(isNewer(undefined, "0.2.0")).toBe(false);
  });

  it("picks the installer that fits each machine, as the build names them", () => {
    const pick = (machine: Machine) => pickInstaller(release.assets ?? [], machine)?.name;
    expect(pick(m("darwin", "arm64"))).toBe("Control-Rod-0.3.0-arm64.dmg");
    expect(pick(m("darwin", "x64"))).toBe("Control-Rod-0.3.0-x64.dmg");
    expect(pick(m("win32", "x64"))).toBe("Control-Rod-0.3.0-x64.exe");
    expect(pick(m("linux", "x64", true))).toBe("Control-Rod-0.3.0-x86_64.AppImage");
    expect(pick(m("linux", "arm64", true))).toBe("Control-Rod-0.3.0-arm64.AppImage");
    expect(pick(m("linux", "x64"))).toBe("Control-Rod-0.3.0-amd64.deb");
    expect(pick(m("linux", "arm64"))).toBe("Control-Rod-0.3.0-arm64.deb");
    expect(pick(m("freebsd", "x64"))).toBeUndefined();
  });

  it("offers a newer release, falls back to the release page, and stays quiet when current", () => {
    expect(offerFor(release, "0.2.0", m("win32", "x64"))).toEqual({
      version: "0.3.0",
      download: "https://example.test/Control-Rod-0.3.0-x64.exe",
      page: release.html_url,
    });
    expect(offerFor({ ...release, assets: [] }, "0.2.0", m("win32", "x64"))?.download).toBe(release.html_url);
    expect(offerFor(release, "0.3.0", m("win32", "x64"))).toBeNull();
    expect(offerFor({ ...release, prerelease: true }, "0.2.0", m("win32", "x64"))).toBeNull();
  });

  it("makes one unauthenticated request and throws when GitHub cannot answer", async () => {
    const seen: string[] = [];
    const ok = (async (url: string, init?: RequestInit) => {
      seen.push(`${url} ${JSON.stringify(init?.headers)}`);
      return new Response(JSON.stringify(release), { status: 200 });
    }) as unknown as typeof fetch;
    expect((await checkForUpdate("0.2.0", m("darwin", "arm64"), { fetchFn: ok }))?.version).toBe("0.3.0");
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain(RELEASES_API);
    expect(seen[0]).not.toMatch(/authorization/i);
    const limited = (async () => new Response("{}", { status: 403 })) as unknown as typeof fetch;
    await expect(checkForUpdate("0.2.0", m("darwin", "arm64"), { fetchFn: limited })).rejects.toThrow("GitHub answered 403");
  });

  it("can be turned off", () => {
    expect(updateCheckEnabled({})).toBe(true);
    for (const v of ["0", "off", "FALSE"]) expect(updateCheckEnabled({ CONTROLROD_UPDATE_CHECK: v })).toBe(false);
  });
});
