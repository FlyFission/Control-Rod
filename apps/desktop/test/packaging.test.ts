import type { Configuration } from "electron-builder";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const testDir = dirname(fileURLToPath(import.meta.url));
const desktopDir = resolve(testDir, "..");

describe("desktop packaging config", () => {
  it("configures Control Rod macOS ad-hoc signed dmg with future Windows/Linux/update stubs", async () => {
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
    expect(config.win?.target).toEqual(["nsis"]);
    expect(config.linux?.target).toEqual(["AppImage", "deb"]);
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
