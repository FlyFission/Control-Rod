#!/usr/bin/env node
// Proves each built installer installs and starts before it is released, on the OS it was built for:
//
// - .dmg (macOS): mounts it read-only and checks the one app inside, including its signature.
// - .AppImage (Linux): unpacks it with its own --appimage-extract.
// - .deb (Linux): unpacks it with dpkg-deb, as dpkg would install it under /opt.
// - .exe (Windows): installs it silently into a scratch folder, then runs its uninstaller.
//
// Each check finds the bundled runtime and license notices, then runs the bundled launcher under the
// app's own Electron (as the app runs it) and the bundled daemon. Writes SHA256SUMS beside the files.
//
// After onixlabs-studio's install gate (MIT; idea only, no code copied), added after they once
// shipped a .dmg that would not open.
//
//   node apps/desktop/verify-installer.mjs apps/desktop/release/*.{dmg,AppImage,deb,exe}
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** What every app's resources folder must hold. */
const RESOURCES = [
  "app.asar",
  "app-runtime/scripts/cr.mjs",
  "app-runtime/services/api/dist",
  "app-runtime/apps/web/dist/index.html",
  "app-runtime/node_modules/proper-lockfile",
  "licenses/LICENSE",
  "licenses/THIRD-PARTY-LICENSES.txt",
];

/** `run` runs a program and returns its output, throwing on failure; the default runs it for real. */
const realRun = (cmd, args, env) => execFileSync(cmd, args, { encoding: "utf8", env: { ...process.env, ...env }, timeout: 60_000 });

/**
 * The checks every installer shares: the resources folder holds the runtime and notices, the launcher
 * starts under the app's own program as Node, and the daemon starts. Returns the problems found.
 */
function verifyLayout({ resources, prefix, exe, exeMissing, daemonName, run }) {
  const problems = [];
  for (const rel of RESOURCES) if (!existsSync(join(resources, rel))) problems.push(`missing ${prefix}${rel}`);
  const notices = join(resources, "licenses", "THIRD-PARTY-LICENSES.txt");
  if (existsSync(notices) && !/\(MIT\)/.test(readFileSync(notices, "utf8"))) problems.push("the license notices list no packages");
  if (!exe) problems.push(exeMissing);
  const attempt = (what, cmd, args, env) => {
    try {
      return run(cmd, args, env);
    } catch (e) {
      problems.push(`${what} failed: ${String(e?.stderr || e?.message || e).trim().split("\n")[0]}`);
      return "";
    }
  };
  // The launcher starts under the app's own Electron as Node, exactly as the app runs it; a missing
  // dependency stops it here rather than on someone's computer.
  if (exe) {
    const out = attempt("the bundled launcher", exe, [join(resources, "app-runtime", "scripts", "cr.mjs"), "--version"], { ELECTRON_RUN_AS_NODE: "1", CONTROLROD_PACKAGED: "1" });
    if (out && !/Control Rod/.test(out)) problems.push(`the bundled launcher printed no version: ${out.trim().slice(0, 120)}`);
  }
  const daemon = join(resources, "app-runtime", "bin", daemonName);
  if (!existsSync(daemon)) problems.push(`missing ${prefix}app-runtime/bin/${daemonName}`);
  else attempt("the bundled daemon", daemon, ["version"]);
  return { problems, attempt };
}

/** Checks one macOS app bundle. An empty list means the app is good. */
export function verifyApp(app, { run = realRun, platform = process.platform } = {}) {
  const contents = join(app, "Contents");
  const exeDir = join(contents, "MacOS");
  const exe = existsSync(exeDir) ? readdirSync(exeDir).map((n) => join(exeDir, n)).find((p) => statSync(p).isFile()) : undefined;
  const pre = [];
  if (!existsSync(join(contents, "Info.plist"))) pre.push("missing Info.plist");
  if (platform === "darwin") {
    try {
      run("codesign", ["--verify", "--deep", "--strict", app]);
    } catch (e) {
      pre.push(`the signature check failed: ${String(e?.stderr || e?.message || e).trim().split("\n")[0]}`);
    }
  }
  const { problems } = verifyLayout({
    resources: join(contents, "Resources"),
    prefix: "Resources/",
    exe,
    exeMissing: "missing the app's program in Contents/MacOS",
    daemonName: "controlrod",
    run,
  });
  return [...pre, ...problems];
}

/**
 * Checks an installed Windows or Linux app folder (the program beside a `resources` folder), as the
 * .exe installer, the .deb or the AppImage leaves it. An empty list means the app is good.
 */
export function verifyInstalled(dir, { run = realRun, platform = process.platform } = {}) {
  const exeName = platform === "win32" ? "Control Rod.exe" : "control-rod";
  const exe = existsSync(join(dir, exeName)) ? join(dir, exeName) : undefined;
  return verifyLayout({
    resources: join(dir, "resources"),
    prefix: "resources/",
    exe,
    exeMissing: `missing the app's program ${exeName}`,
    daemonName: platform === "win32" ? "controlrod.exe" : "controlrod",
    run,
  }).problems;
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

/** Unpacks an AppImage with its own --appimage-extract (Linux). */
function openAppImage(file) {
  const work = mkdtempSync(join(tmpdir(), "cr-appimage-"));
  chmodSync(file, 0o755);
  execFileSync(file, ["--appimage-extract"], { cwd: work, stdio: "ignore" });
  return { dirs: [join(work, "squashfs-root")], close: () => rmSync(work, { recursive: true, force: true }) };
}

/** Unpacks a .deb with dpkg-deb, as dpkg installs it, and finds the app folder under /opt (Linux). */
function openDeb(file) {
  const work = mkdtempSync(join(tmpdir(), "cr-deb-"));
  execFileSync("dpkg-deb", ["-x", file, work]);
  const opt = join(work, "opt");
  const dirs = existsSync(opt) ? readdirSync(opt).map((n) => join(opt, n)).filter((p) => existsSync(join(p, "resources"))) : [];
  return { dirs, close: () => rmSync(work, { recursive: true, force: true }) };
}

/** Runs one clean-up step after the check; a failure is a warning, never the check's result. */
export function tidyUp(what, step, warn = console.warn) {
  try {
    step();
    return true;
  } catch (err) {
    warn(`Could not ${what} after the check (${err?.code ?? err?.message ?? err}); the result above stands.`);
    return false;
  }
}

/** How long a silent Windows install may take before the check gives up. */
export const INSTALL_TIMEOUT_MS = 15 * 60_000;

/** Installs a Windows NSIS installer silently into a scratch folder; closing runs its uninstaller. */
function openExe(file) {
  const work = mkdtempSync(join(tmpdir(), "cr-exe-"));
  const target = join(work, "Control Rod");
  // NSIS reads /D= as the last argument, unquoted, even with spaces. A silent install of the whole
  // app took 2.5 to over 5 minutes on GitHub's Windows runners (Dec 11; 5 minutes was the old limit
  // and timed out), so allow 15 and say how long it took.
  const started = Date.now();
  execFileSync(file, ["/S", `/D=${target}`], { stdio: "inherit", timeout: INSTALL_TIMEOUT_MS });
  console.log(`${basename(file)} installed in ${Math.round((Date.now() - started) / 1000)} s`);
  return {
    dirs: existsSync(target) ? [target] : [],
    // The verdict is printed before this runs. NSIS's silent uninstaller copies itself away and
    // keeps running after it returns (or hangs), so removing the folder can race it on Windows
    // (EPERM, ETIMEDOUT). The folder is scratch on a throwaway runner: a leftover is only a warning.
    close: () => {
      const uninstaller = join(target, "Uninstall Control Rod.exe");
      tidyUp("run the uninstaller", () => {
        if (existsSync(uninstaller)) execFileSync(uninstaller, ["/S"], { stdio: "ignore", timeout: 120_000 });
      });
      tidyUp(`remove ${work}`, () => rmSync(work, { recursive: true, force: true, maxRetries: 5 }));
    },
  };
}

/** Which OS checks each kind of installer, and how. */
const KINDS = {
  ".dmg": { platform: "darwin", open: (f) => { const m = mount(f); return { dirs: m.apps, close: m.unmount }; }, check: (d) => verifyApp(d) },
  ".appimage": { platform: "linux", open: openAppImage, check: (d) => verifyInstalled(d) },
  ".deb": { platform: "linux", open: openDeb, check: (d) => verifyInstalled(d) },
  ".exe": { platform: "win32", open: openExe, check: (d) => verifyInstalled(d) },
};

export function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/** Lines for SHA256SUMS, in the format `shasum -a 256 -c` reads. */
export function sumsFor(files) {
  return files.map((f) => `${sha256(f)}  ${basename(f)}\n`).join("");
}

function main(files) {
  if (!files.length) {
    console.error("usage: node apps/desktop/verify-installer.mjs <installer>... (.dmg, .AppImage, .deb or .exe)");
    return 2;
  }
  let failed = false;
  for (const file of files.map((f) => resolve(f))) {
    const kind = KINDS[extname(file).toLowerCase()];
    if (!kind) {
      failed = true;
      console.error(`✗ ${basename(file)}: not an installer this check knows`);
      continue;
    }
    if (kind.platform !== process.platform) {
      failed = true;
      console.error(`✗ ${basename(file)}: check it on ${kind.platform}, where it installs`);
      continue;
    }
    const { dirs, close } = kind.open(file);
    try {
      const problems = dirs.length === 1 ? kind.check(dirs[0]) : [`expected one app in it, found ${dirs.length}`];
      if (problems.length) {
        failed = true;
        console.error(`✗ ${basename(file)}\n${problems.map((p) => `  - ${p}`).join("\n")}`);
      } else {
        console.log(`✓ ${basename(file)}: installs, carries its notices, and its launcher and daemon start`);
      }
    } finally {
      close();
    }
  }
  if (failed) return 1;
  const all = files.map((f) => resolve(f));
  const sums = join(dirname(all[0]), "SHA256SUMS");
  writeFileSync(sums, sumsFor(all));
  console.log(`SHA256SUMS written to ${sums}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
