import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const desktopDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
type Run = (cmd: string, args: string[], env?: Record<string, string>) => string;
type Check = (app: string, o?: { run?: Run; platform?: string }) => string[];
type Mod = { verifyApp: Check; verifyInstalled: Check; sumsFor: (f: string[]) => string };
const load = async () => (await import(pathToFileURL(join(desktopDir, "verify-installer.mjs")).href)) as Mod;

function app(skip: string[] = []): string {
  const root = join(mkdtempSync(join(tmpdir(), "cr-app-")), "Control Rod.app");
  const files: Record<string, string> = {
    "Contents/Info.plist": "<plist/>",
    "Contents/MacOS/Control Rod": "",
    "Contents/Resources/app.asar": "",
    "Contents/Resources/app-runtime/scripts/cr.mjs": "",
    "Contents/Resources/app-runtime/services/api/dist/server.js": "",
    "Contents/Resources/app-runtime/apps/web/dist/index.html": "",
    "Contents/Resources/app-runtime/node_modules/proper-lockfile/package.json": "{}",
    "Contents/Resources/app-runtime/bin/controlrod": "",
    "Contents/Resources/licenses/LICENSE": "Apache",
    "Contents/Resources/licenses/THIRD-PARTY-LICENSES.txt": "commander 14.0.0 (MIT)",
  };
  for (const [rel, text] of Object.entries(files)) {
    if (skip.some((s) => rel.includes(s))) continue;
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  return root;
}

/** An installed Windows or Linux app folder: the program beside `resources`. */
function installed(platform: "linux" | "win32", skip: string[] = []): string {
  const root = join(mkdtempSync(join(tmpdir(), "cr-inst-")), "Control Rod");
  const exe = platform === "win32" ? "Control Rod.exe" : "control-rod";
  const daemon = platform === "win32" ? "controlrod.exe" : "controlrod";
  const files: Record<string, string> = {
    [exe]: "",
    "resources/app.asar": "",
    "resources/app-runtime/scripts/cr.mjs": "",
    "resources/app-runtime/services/api/dist/server.js": "",
    "resources/app-runtime/apps/web/dist/index.html": "",
    "resources/app-runtime/node_modules/proper-lockfile/package.json": "{}",
    [`resources/app-runtime/bin/${daemon}`]: "",
    "resources/licenses/LICENSE": "Apache",
    "resources/licenses/THIRD-PARTY-LICENSES.txt": "commander 14.0.0 (MIT)",
  };
  for (const [rel, text] of Object.entries(files)) {
    if (skip.some((s) => rel.includes(s))) continue;
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  return root;
}

describe("the Windows and Linux install check", () => {
  for (const platform of ["linux", "win32"] as const) {
    it(`passes a whole ${platform} app, running its launcher as the app does`, async () => {
      const { verifyInstalled } = await load();
      const calls: string[] = [];
      const run: Run = (cmd, args, env) => {
        const name = cmd.split(/[\\/]/).pop() ?? "";
        calls.push(`${name} ${args.map((a) => a.split(/[\\/]/).pop()).join(" ")}${env?.ELECTRON_RUN_AS_NODE ? " (as node)" : ""}`);
        return name.startsWith("controlrod") ? "0.2.0\n" : "Control Rod 0.2.0 (2026-12-08)\n";
      };
      expect(verifyInstalled(installed(platform), { run, platform })).toEqual([]);
      const [exe, daemon] = platform === "win32" ? ["Control Rod.exe", "controlrod.exe"] : ["control-rod", "controlrod"];
      expect(calls).toEqual([`${exe} cr.mjs --version (as node)`, `${daemon} version`]);
    });
  }

  it("names what is missing, including the Windows daemon", async () => {
    const { verifyInstalled } = await load();
    const run: Run = () => "Control Rod 0.2.0";
    expect(verifyInstalled(installed("win32", ["controlrod.exe", "Control Rod.exe", "app.asar"]), { run, platform: "win32" })).toEqual([
      "missing resources/app.asar",
      "missing the app's program Control Rod.exe",
      "missing resources/app-runtime/bin/controlrod.exe",
    ]);
  });
});

describe("the .dmg install check", () => {
  it("passes a whole app whose launcher and daemon start, running the launcher as the app does", async () => {
    const { verifyApp } = await load();
    const calls: string[] = [];
    const run: Run = (cmd, args, env) => {
      calls.push(`${cmd.split("/").pop()} ${args.map((a) => a.split("/").pop()).join(" ")}${env?.ELECTRON_RUN_AS_NODE ? " (as node)" : ""}`);
      return cmd.endsWith("Control Rod") ? "Control Rod 0.2.0 (2026-12-05)\n" : "0.2.0\n";
    };
    expect(verifyApp(app(), { run, platform: "darwin" })).toEqual([]);
    expect(calls).toEqual(["codesign --verify --deep --strict Control Rod.app", "Control Rod cr.mjs --version (as node)", "controlrod version"]);
  });

  it("names what is missing or does not start", async () => {
    const { verifyApp } = await load();
    const run: Run = (cmd) => {
      if (cmd.endsWith("Control Rod")) throw Object.assign(new Error("x"), { stderr: "Cannot find package 'proper-lockfile'" });
      return "";
    };
    const problems = verifyApp(app(["proper-lockfile", "THIRD-PARTY"]), { run, platform: "linux" });
    expect(problems).toEqual([
      "missing Resources/app-runtime/node_modules/proper-lockfile",
      "missing Resources/licenses/THIRD-PARTY-LICENSES.txt",
      "the bundled launcher failed: Cannot find package 'proper-lockfile'",
    ]);
  });

  it("writes SHA256SUMS in the format shasum -c reads", async () => {
    const { sumsFor } = await load();
    const f = join(mkdtempSync(join(tmpdir(), "cr-sum-")), "Control-Rod-0.2.0-arm64.dmg");
    writeFileSync(f, "abc");
    expect(sumsFor([f])).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  Control-Rod-0.2.0-arm64.dmg\n");
  });
});

describe("clean-up after a check", () => {
  it("turns a failed clean-up into a warning instead of failing a check that passed", async () => {
    const { tidyUp } = await import(pathToFileURL(resolve(dirname(fileURLToPath(import.meta.url)), "../verify-installer.mjs")).href);
    const warnings: string[] = [];
    const eperm = Object.assign(new Error("operation not permitted, scandir"), { code: "EPERM" });
    const ok = tidyUp("remove the scratch folder", () => { throw eperm; }, (m: string) => warnings.push(m));
    expect(ok).toBe(false);
    expect(warnings).toEqual(["Could not remove the scratch folder after the check (EPERM); the result above stands."]);
    expect(tidyUp("run the uninstaller", () => {}, (m: string) => warnings.push(m))).toBe(true);
    expect(warnings).toHaveLength(1);
  });
});
