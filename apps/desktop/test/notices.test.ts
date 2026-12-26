import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const desktopDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

type Component = { name: string; version: string; license: string; texts: { file: string; text: string }[] };
type Notices = {
  npmPackages: (root: string) => Component[];
  goModules: (binary: string, run?: (cmd: string, args: string[]) => string) => Component[];
  renderNotices: (c: Component[]) => string;
  resourcesDir: (out: string, platform: string, product: string) => string;
  writeNotices: (ctx: unknown) => Promise<void>;
};
const load = async () => (await import(pathToFileURL(join(desktopDir, "notices.mjs")).href)) as Notices;

function pkg(dir: string, manifest: Record<string, unknown>, files: Record<string, string> = {}) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
  for (const [n, t] of Object.entries(files)) writeFileSync(join(dir, n), t);
}

function runtimeTree(): string {
  const root = mkdtempSync(join(tmpdir(), "cr-notices-"));
  pkg(join(root, "node_modules", "commander"), { name: "commander", version: "14.0.0", license: "MIT" }, { LICENSE: "MIT License\nCopyright TJ" });
  pkg(join(root, "node_modules", "@scope", "thing"), { name: "@scope/thing", version: "1.0.0", license: { type: "Apache-2.0" } }, { "LICENSE.txt": "Apache", NOTICE: "Notice text" });
  // pnpm's store, as `pnpm deploy --legacy` lays it out, with the same package twice.
  pkg(join(root, "services", "api", "node_modules", ".pnpm", "fastify@5.0.0", "node_modules", "fastify"), { name: "fastify", version: "5.0.0", license: "MIT" }, { LICENSE: "fastify MIT" });
  pkg(join(root, "services", "api", "node_modules", "fastify"), { name: "fastify", version: "5.0.0", license: "MIT" }, { LICENSE: "fastify MIT" });
  pkg(join(root, "services", "api", "node_modules", "fastify", "node_modules", "nested"), { name: "nested", version: "2.0.0", license: "ISC" });
  // The app's own workspace package is private and not a third party.
  pkg(join(root, "services", "api"), { name: "@control-rod/api", version: "0.1.0", private: true });
  return root;
}

describe("desktop license notices", () => {
  it("lists every bundled npm package once, with its license and license files", async () => {
    const { npmPackages } = await load();
    const found = npmPackages(runtimeTree());
    expect(found.map((c) => `${c.name}@${c.version} ${c.license}`)).toEqual([
      "@scope/thing@1.0.0 Apache-2.0",
      "commander@14.0.0 MIT",
      "fastify@5.0.0 MIT",
      "nested@2.0.0 ISC",
    ]);
    expect(found[0]!.texts.map((t) => t.file)).toEqual(["LICENSE.txt", "NOTICE"]);
  });

  it("reads the Go modules built into the daemon from go version -m", async () => {
    const { goModules } = await load();
    const binary = join(mkdtempSync(join(tmpdir(), "cr-go-")), "controlrod");
    writeFileSync(binary, "");
    const cache = mkdtempSync(join(tmpdir(), "cr-gocache-"));
    mkdirSync(join(cache, "github.com", "!burnt!sushi", "toml@v1.0.0"), { recursive: true });
    writeFileSync(join(cache, "github.com", "!burnt!sushi", "toml@v1.0.0", "COPYING"), "MIT toml");
    const run = (_cmd: string, args: string[]) =>
      args[0] === "env" ? `${cache}\n` : "x: go1.25\n\tpath\tgithub.com/flyfission/control-rod/daemon/cmd/controlrod\n\tdep\tgithub.com/BurntSushi/toml\tv1.0.0\th1:abc\n\tdep\tgithub.com/creack/pty\tv1.1.24\th1:def\n";
    const mods = goModules(binary, run);
    expect(mods.map((m) => `${m.name}@${m.version}`)).toEqual(["github.com/BurntSushi/toml@v1.0.0", "github.com/creack/pty@v1.1.24"]);
    expect(mods[0]!.texts).toEqual([{ file: "COPYING", text: "MIT toml" }]);
    expect(goModules("/no/such/binary")).toEqual([]);
  });

  it("writes licenses/ into a packed macOS app's resources", async () => {
    const { writeNotices, resourcesDir } = await load();
    const out = mkdtempSync(join(tmpdir(), "cr-packed-"));
    const resources = resourcesDir(out, "darwin", "Control Rod");
    expect(resources).toBe(join(out, "Control Rod.app", "Contents", "Resources"));
    pkg(join(resources, "app-runtime", "node_modules", "commander"), { name: "commander", version: "14.0.0", license: "MIT" }, { LICENSE: "MIT License" });
    await writeNotices({ appOutDir: out, electronPlatformName: "darwin", packager: { appInfo: { productFilename: "Control Rod" } } });
    const text = readFileSync(join(resources, "licenses", "THIRD-PARTY-LICENSES.txt"), "utf8");
    expect(text).toContain("commander 14.0.0 (MIT)");
    expect(text).toContain("MIT License");
    expect(readFileSync(join(resources, "licenses", "LICENSE"), "utf8")).toContain("Apache License");
    expect(readFileSync(join(resources, "licenses", "THIRD_PARTY_NOTICES.md"), "utf8")).toContain("Third-party notices");
  });

  it("runs after packing, before the app is signed", async () => {
    const mod = (await import(pathToFileURL(join(desktopDir, "electron-builder.config.mjs")).href)) as { default: { afterPack?: unknown } };
    expect(typeof mod.default.afterPack).toBe("function");
  });
});
