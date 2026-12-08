#!/usr/bin/env node
// Stages the self-contained Control Rod runtime (web UI, API + embedded PostgreSQL, Go daemon,
// launcher scripts, packs, vendor-family table) into apps/desktop/runtime/ and invokes
// electron-builder to package the desktop app for the machine it runs on: a .dmg on macOS, an NSIS
// installer (.exe) on Windows, an AppImage and a .deb on Linux. The staged daemon and PostgreSQL
// binaries are the host's, so each OS and architecture is built on its own machine.
//
// Usage:
//   node scripts/build-desktop.mjs                 # build + stage + package this OS's installer
//   node scripts/build-desktop.mjs --stage-only    # build + stage runtime only (works on Linux CI)
//   node scripts/build-desktop.mjs --dir           # build + stage + unpacked app directory
//   node scripts/build-desktop.mjs --skip-build    # reuse existing dist/ builds when staging
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { builderTargets } from "./lib/desktop-targets.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const desktopDir = join(root, "apps", "desktop");
const runtimeDir = join(desktopDir, "runtime");

const args = new Set(process.argv.slice(2));
const stageOnly = args.has("--stage-only");
const dirOnly = args.has("--dir");
const skipBuild = args.has("--skip-build");

function run(cmd, cmdArgs, opts = {}) {
  console.log(`> ${cmd} ${cmdArgs.join(" ")}`);
  // pnpm is a .cmd script on Windows, which Node starts only through the shell. Every argument here
  // is a fixed word or a path inside the checkout.
  const r = spawnSync(cmd, cmdArgs, { cwd: root, stdio: "inherit", shell: process.platform === "win32" && cmd === "pnpm", ...opts });
  if (r.status !== 0) {
    console.error(`Command failed (${r.status ?? r.signal}): ${cmd} ${cmdArgs.join(" ")}`);
    process.exit(r.status ?? 1);
  }
}

function copyRequired(src, dest) {
  if (!existsSync(src)) {
    throw new Error(`Expected build output missing: ${src}`);
  }
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(src, dest, { recursive: true, dereference: true });
}

if (!skipBuild) {
  run("pnpm", ["--filter", "@control-rod/web", "build"]);
  run("pnpm", ["--filter", "@control-rod/api", "build"]);
  run("pnpm", ["--filter", "@control-rod/desktop", "build"]);
}

console.log("Staging self-contained Control Rod runtime into apps/desktop/runtime/...");
rmSync(runtimeDir, { recursive: true, force: true });
mkdirSync(runtimeDir, { recursive: true });

// 1. Launcher scripts and root package.json (for scripts/cr.mjs dependency check)
copyRequired(join(root, "scripts", "cr.mjs"), join(runtimeDir, "scripts", "cr.mjs"));
copyRequired(join(root, "scripts", "lib"), join(runtimeDir, "scripts", "lib"));
const rootPkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
writeFileSync(
  join(runtimeDir, "package.json"),
  `${JSON.stringify({ name: rootPkg.name, private: true, type: "module", dependencies: rootPkg.dependencies }, null, 2)}\n`,
);

// 2. Built web UI, and the theme packs the control plane reads from apps/web/public/floor-themes
copyRequired(join(root, "apps", "web", "dist"), join(runtimeDir, "apps", "web", "dist"));
copyRequired(
  join(root, "apps", "web", "public", "floor-themes"),
  join(runtimeDir, "apps", "web", "public", "floor-themes"),
);

/**
 * Removes every symlink under `dir` that dangles or leads outside `within`. `pnpm deploy` leaves the
 * package's link to itself (.pnpm/node_modules/@control-rod/api -> the source tree's services/api); inside
 * the app bundle that link dangles and code signing stops on it. Nothing in the runtime needs it.
 */
function dropOutsideLinks(dir, within) {
  const inside = realpathSync(within) + sep;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      let real;
      try { real = realpathSync(p); } catch { real = undefined; }
      if (!real || !real.startsWith(inside)) {
        console.log(`  dropping link outside the runtime: ${p.slice(within.length + 1)}`);
        rmSync(p);
      }
    } else if (entry.isDirectory() && !lstatSync(p).isSymbolicLink()) {
      dropOutsideLinks(p, within);
    }
  }
}

// 3. Built control plane API, WASM kernel, and production node_modules (dereferenced, no external symlinks)
const apiStage = join(runtimeDir, "services", "api");
run("pnpm", ["--filter", "@control-rod/api", "deploy", "--prod", "--legacy", apiStage]);
dropOutsideLinks(apiStage, runtimeDir);
copyRequired(join(root, "services", "api", "dist"), join(apiStage, "dist"));
copyRequired(join(root, "services", "api", "kernel"), join(apiStage, "kernel"));

// 4. Root launcher production dependencies (commander, proper-lockfile) and their transitive deps
//    from pnpm's virtual store, dereferenced so runtime/node_modules is completely self-contained.
function stageModuleTree(pkgPath, targetNodeModules, visited = new Set()) {
  const realPkg = realpathSync(pkgPath);
  const storeNodeModules = dirname(realPkg);
  for (const entry of readdirSync(storeNodeModules)) {
    if (entry.startsWith(".") || visited.has(entry)) continue;
    visited.add(entry);
    const src = join(storeNodeModules, entry);
    copyRequired(src, join(targetNodeModules, entry));
    stageModuleTree(src, targetNodeModules, visited);
  }
}
for (const dep of Object.keys(rootPkg.dependencies ?? {})) {
  const depSrc = join(root, "node_modules", dep);
  if (existsSync(depSrc)) {
    stageModuleTree(depSrc, join(runtimeDir, "node_modules"));
  }
}

// 5. Shared data files read at runtime by services/api (vendor-family table, json schemas, packs)
copyRequired(
  join(root, "daemon", "internal", "runner", "models.json"),
  join(runtimeDir, "daemon", "internal", "runner", "models.json"),
);
copyRequired(
  join(root, "spec", "generated", "json-schema"),
  join(runtimeDir, "spec", "generated", "json-schema"),
);
copyRequired(join(root, "spec", "mappings"), join(runtimeDir, "spec", "mappings"));
if (existsSync(join(root, "packs"))) {
  copyRequired(join(root, "packs"), join(runtimeDir, "packs"));
}

// 6. Compile Go daemon binary into runtime/bin/controlrod
const daemonName = process.platform === "win32" ? "controlrod.exe" : "controlrod";
const daemonOut = join(runtimeDir, "bin", daemonName);
mkdirSync(dirname(daemonOut), { recursive: true });
run("go", ["build", "-o", daemonOut, "./cmd/controlrod"], { cwd: join(root, "daemon") });

console.log("Runtime staged successfully.");

if (stageOnly) {
  console.log("--stage-only set; skipping electron-builder.");
  process.exit(0);
}

// 7. Package with electron-builder
const builderArgs = dirOnly
  ? ["exec", "electron-builder", "--config", "electron-builder.config.mjs", "--dir"]
  : ["exec", "electron-builder", "--config", "electron-builder.config.mjs", ...builderTargets()];

run("pnpm", builderArgs, { cwd: desktopDir });
console.log("Desktop package built in apps/desktop/release/.");
