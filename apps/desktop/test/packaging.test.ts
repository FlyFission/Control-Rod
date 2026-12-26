import type { Configuration } from "electron-builder";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const testDir = dirname(fileURLToPath(import.meta.url));
const desktopDir = resolve(testDir, "..");

describe("desktop packaging config", () => {
  it("configures the macOS .dmg, the Windows installer and the Linux AppImage and .deb", async () => {
    const mod = (await import(pathToFileURL(join(desktopDir, "electron-builder.config.mjs")).href)) as {
      default: Configuration;
    };
    const config = mod.default;
    expect(config.productName).toBe("Control Rod");
    expect(config.appId).toBe("com.flyfission.control-rod");
    // Ad-hoc signed: an unsigned Electron app is reported as "damaged" on Apple Silicon.
    expect(config.mac?.identity).toBe("-");
    const macTargets = config.mac?.target as { target: string; arch: string[] }[];
    // One arch per build: the staged daemon and PostgreSQL binaries are the host's.
    expect(macTargets).toEqual([{ target: "dmg", arch: [process.arch === "x64" ? "x64" : "arm64"] }]);
    expect(config.publish).toBeNull();
    // Fuses: no inspector on the shipped binary and app code only from app.asar; runAsNode stays for the launcher.
    expect(config.electronFuses).toMatchObject({ runAsNode: true, enableNodeCliInspectArguments: false, onlyLoadAppFromAsar: true });
    // Windows: a per-user NSIS installer for x64, no administrator prompt, work kept on uninstall.
    expect(config.win?.target).toEqual([{ target: "nsis", arch: ["x64"] }]);
    expect(config.nsis).toMatchObject({ oneClick: false, perMachine: false, deleteAppDataOnUninstall: false });
    // Linux: AppImage and .deb for the build machine's arch; the .deb depends on the agent sandbox tools, on top of Electron's own.
    const host = process.arch === "x64" ? "x64" : "arm64";
    expect(config.linux?.target).toEqual([
      { target: "AppImage", arch: [host] },
      { target: "deb", arch: [host] },
    ]);
    expect(config.deb?.depends).toEqual([
      "libgtk-3-0", "libnotify4", "libnss3", "libxss1", "libxtst6", "xdg-utils", "libatspi2.0-0", "libuuid1", "libsecret-1-0",
      "libasound2t64 | libasound2", "bubblewrap", "socat",
    ]);
    // The .deb's `controlrod` command runs the app's own launcher under the app executable.
    const cli = join(desktopDir, "linux", "controlrod");
    expect(config.deb?.fpm).toEqual([`${cli}=/usr/bin/controlrod`]);
    const script = readFileSync(cli, "utf8");
    expect(script.startsWith("#!/bin/sh\n")).toBe(true);
    expect(script).toContain('export CONTROLROD_DAEMON_BIN="$app/resources/app-runtime/bin/controlrod"');
    expect(script).toContain('exec "$app/control-rod" "$app/resources/app-runtime/scripts/cr.mjs" "$@"');
    // The .deb needs a maintainer and homepage; neither names a person's private address.
    expect(config.linux?.maintainer).toMatch(/users\.noreply\.github\.com/);
    const pkg = JSON.parse(readFileSync(join(desktopDir, "package.json"), "utf8")) as { homepage?: string; desktopName?: string };
    expect(pkg.homepage).toBe("https://github.com/FlyFission/Control-Rod");
    expect(pkg.desktopName).toBe("control-rod.desktop");
  });

  it("includes required dock icon assets and the calm loading screen", () => {
    for (const rel of ["assets/icon.png", "assets/icon.icns", "assets/icon.ico", "assets/icon.svg", "renderer/loading.html"]) {
      expect(existsSync(join(desktopDir, rel)), `missing ${rel}`).toBe(true);
    }
    const html = readFileSync(join(desktopDir, "renderer", "loading.html"), "utf8");
    expect(html).toContain("<title>Control Rod</title>");
    expect(html).toContain("Try again");
    expect(html).toContain("Technical details");
  });

  it("signs ad-hoc by default and with a Developer ID under the hardened runtime when a certificate is given", async () => {
    const { macSigning } = (await import(pathToFileURL(join(desktopDir, "electron-builder.config.mjs")).href)) as {
      macSigning: (env: NodeJS.ProcessEnv) => Record<string, unknown>;
    };
    expect(macSigning({})).toEqual({ identity: "-", hardenedRuntime: false });
    for (const env of [{ CSC_LINK: "base64-p12" }, { CSC_NAME: "Developer ID Application: Example (TEAM123456)" }]) {
      const signed = macSigning(env);
      expect(signed.identity).toBeUndefined();
      expect(signed.hardenedRuntime).toBe(true);
      expect(signed.entitlements).toBe("assets/entitlements.mac.plist");
      expect(signed.entitlementsInherit).toBe("assets/entitlements.mac.plist");
    }
    const plist = readFileSync(join(desktopDir, "assets", "entitlements.mac.plist"), "utf8");
    for (const key of ["allow-jit", "allow-unsigned-executable-memory", "disable-library-validation"]) {
      expect(plist).toContain(`com.apple.security.cs.${key}`);
    }
  });
});

describe("the .deb's Electron dependencies", () => {
  it("match electron-builder's own default list, so adding ours drops none", async () => {
    const { ELECTRON_DEB_DEPENDS } = (await import(pathToFileURL(join(desktopDir, "electron-builder.config.mjs")).href)) as { ELECTRON_DEB_DEPENDS: string[] };
    const { createRequire } = await import("node:module");
    const require = createRequire(import.meta.url);
    const fpm = require("app-builder-lib/out/targets/FpmTarget.js");
    const defaults = fpm.default.prototype.getDefaultDepends.call({}, "deb");
    expect(ELECTRON_DEB_DEPENDS).toEqual(defaults);
  });
});
