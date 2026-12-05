#!/usr/bin/env node
// Proves a built .dmg installs and starts before it is released: mounts it read-only, finds the one
// app inside, checks its signature, its license notices and its bundled runtime, and runs the
// bundled launcher and daemon from the mounted copy. Writes SHA256SUMS beside the .dmg files.
//
// After onixlabs-studio's install gate (MIT; idea only, no code copied), added after they once
// shipped a .dmg that would not open.
//
//   node apps/desktop/verify-dmg.mjs apps/desktop/release/*.dmg
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** What an app must hold, relative to Contents/. */
const REQUIRED = [
  "Info.plist",
  "Resources/app.asar",
  "Resources/app-runtime/scripts/cr.mjs",
  "Resources/app-runtime/services/api/dist",
  "Resources/app-runtime/apps/web/dist/index.html",
  "Resources/app-runtime/node_modules/proper-lockfile",
  "Resources/licenses/LICENSE",
  "Resources/licenses/THIRD-PARTY-LICENSES.txt",
];

/**
 * Checks one app bundle. `run` runs a program and returns its output (throwing on failure); the
 * default runs it for real. Returns the problems found; an empty list means the app is good.
 */
export function verifyApp(app, { run = (cmd, args, env) => execFileSync(cmd, args, { encoding: "utf8", env: { ...process.env, ...env }, timeout: 60_000 }), platform = process.platform } = {}) {
  const problems = [];
  const contents = join(app, "Contents");
  for (const rel of REQUIRED) if (!existsSync(join(contents, rel))) problems.push(`missing ${rel}`);
  const notices = join(contents, "Resources", "licenses", "THIRD-PARTY-LICENSES.txt");
  if (existsSync(notices) && !/\(MIT\)/.test(readFileSync(notices, "utf8"))) problems.push("the license notices list no packages");
  const exeDir = join(contents, "MacOS");
  const exe = existsSync(exeDir) ? readdirSync(exeDir).map((n) => join(exeDir, n)).find((p) => statSync(p).isFile()) : undefined;
  if (!exe) problems.push("missing the app's program in Contents/MacOS");
  const attempt = (what, cmd, args, env) => {
    try {
      return run(cmd, args, env);
    } catch (e) {
      problems.push(`${what} failed: ${String(e?.stderr || e?.message || e).trim().split("\n")[0]}`);
      return "";
    }
  };
  if (platform === "darwin") attempt("the signature check", "codesign", ["--verify", "--deep", "--strict", app]);
  // The launcher starts under the app's own Electron as Node, exactly as the app runs it; a missing
  // dependency stops it here rather than on someone's Mac.
  if (exe) {
    const out = attempt("the bundled launcher", exe, [join(contents, "Resources", "app-runtime", "scripts", "cr.mjs"), "--version"], { ELECTRON_RUN_AS_NODE: "1", CONTROLROD_PACKAGED: "1" });
    if (out && !/Control Rod/.test(out)) problems.push(`the bundled launcher printed no version: ${out.trim().slice(0, 120)}`);
  }
  const daemon = join(contents, "Resources", "app-runtime", "bin", "controlrod");
  if (!existsSync(daemon)) problems.push("missing Resources/app-runtime/bin/controlrod");
  else attempt("the bundled daemon", daemon, ["version"]);
  return problems;
}

/** Mounts a .dmg read-only (macOS), returns the apps in it and a function that unmounts it. */
function mount(dmg) {
  const point = mkdtempSync(join(tmpdir(), "cr-dmg-"));
  execFileSync("hdiutil", ["attach", dmg, "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", point], { stdio: "inherit" });
  const apps = readdirSync(point).filter((n) => n.endsWith(".app")).map((n) => join(point, n));
  return {
    apps,
    unmount: () => {
      try {
        execFileSync("hdiutil", ["detach", point, "-force"], { stdio: "ignore" });
      } finally {
        rmSync(point, { recursive: true, force: true });
      }
    },
  };
}

export function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/** Lines for SHA256SUMS, in the format `shasum -a 256 -c` reads. */
export function sumsFor(files) {
  return files.map((f) => `${sha256(f)}  ${basename(f)}\n`).join("");
}

function main(dmgs) {
  if (!dmgs.length) {
    console.error("usage: node apps/desktop/verify-dmg.mjs <file.dmg>...");
    return 2;
  }
  if (process.platform !== "darwin") {
    console.error("verify-dmg mounts the .dmg with hdiutil and runs on macOS only.");
    return 2;
  }
  let failed = false;
  for (const dmg of dmgs) {
    const { apps, unmount } = mount(resolve(dmg));
    try {
      const problems = apps.length === 1 ? verifyApp(apps[0]) : [`expected one app in the .dmg, found ${apps.length}`];
      if (problems.length) {
        failed = true;
        console.error(`✗ ${basename(dmg)}\n${problems.map((p) => `  - ${p}`).join("\n")}`);
      } else {
        console.log(`✓ ${basename(dmg)}: ${basename(apps[0])} mounts, is signed, carries its notices, and its launcher and daemon start`);
      }
    } finally {
      unmount();
    }
  }
  if (failed) return 1;
  const dir = dirname(resolve(dmgs[0]));
  const all = dmgs.map((d) => resolve(d));
  writeFileSync(join(dir, "SHA256SUMS"), sumsFor(all));
  console.log(`SHA256SUMS written to ${join(dir, "SHA256SUMS")}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
