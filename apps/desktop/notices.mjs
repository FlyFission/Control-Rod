// License notices for everything the desktop app ships, written into the app when it is packed.
//
// After onixlabs-studio (MIT; idea only, no code copied), which ships a notices file generated from
// what is bundled. Here the packed app's staged runtime is read as it is: every npm package under it
// and every Go module built into the daemon. Each gets its name, version, declared license and the
// text of its license and notice files, so the notices always match what is inside the app.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(desktopDir, "..", "..");

/** Files whose text is a license or a notice, matched on the file name. */
const LICENSE_FILE = /^(licen[cs]e|copying|notice)([.-].*)?$/i;
/** The largest license file copied; anything bigger is named but not inlined. */
const TEXT_MAX = 128 * 1024;

function licenseTexts(dir) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((n) => LICENSE_FILE.test(n))
    .sort()
    .flatMap((n) => {
      const p = join(dir, n);
      try {
        const st = statSync(p);
        if (!st.isFile()) return [];
        if (st.size > TEXT_MAX) return [{ file: n, text: `(${n} is ${st.size} bytes; see the package's source.)` }];
        return [{ file: n, text: readFileSync(p, "utf8").trim() }];
      } catch {
        return [];
      }
    });
}

function declaredLicense(pkg) {
  if (typeof pkg.license === "string") return pkg.license;
  if (pkg.license && typeof pkg.license.type === "string") return pkg.license.type;
  if (Array.isArray(pkg.licenses)) return pkg.licenses.map((l) => (typeof l === "string" ? l : l?.type)).filter(Boolean).join(" OR ");
  return "UNKNOWN";
}

/**
 * Every npm package found under `root`, by walking each node_modules folder (pnpm's .pnpm store
 * included). Packages are keyed by name and version, so one copied twice is listed once.
 */
export function npmPackages(root) {
  const found = new Map();
  // pnpm links packages into place, so links are followed; each real folder is read once.
  const seen = new Set();
  const isDir = (e, p) => e.isDirectory() || (e.isSymbolicLink() && safeIsDir(p));
  const first = (p) => {
    let real;
    try {
      real = realpathSync(p);
    } catch {
      return false;
    }
    if (seen.has(real)) return false;
    seen.add(real);
    return true;
  };
  const visit = (dir, depth) => {
    if (depth > 40) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (!isDir(e, p)) continue;
      if (e.name === "node_modules") {
        visitModules(p, depth + 1);
      } else if (!e.name.startsWith(".")) {
        visit(p, depth + 1);
      }
    }
  };
  const modulesSeen = new Set();
  const visitModules = (nm, depth) => {
    if (modulesSeen.has(nm)) return;
    modulesSeen.add(nm);
    let entries;
    try {
      entries = readdirSync(nm, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(nm, e.name);
      if (!isDir(e, p)) continue;
      if (e.name === ".pnpm") {
        visit(p, depth + 1);
      } else if (e.name.startsWith("@")) {
        for (const s of safeDirs(p)) addPackage(join(p, s), depth + 1);
      } else if (!e.name.startsWith(".")) {
        addPackage(p, depth + 1);
      }
    }
  };
  const addPackage = (dir, depth) => {
    if (!first(dir)) return;
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) {
      try {
        const pkg = JSON.parse(readFileSync(manifest, "utf8"));
        if (typeof pkg.name === "string" && typeof pkg.version === "string") {
          const key = `${pkg.name}@${pkg.version}`;
          if (!found.has(key) && !pkg.private) found.set(key, { name: pkg.name, version: pkg.version, license: declaredLicense(pkg), texts: licenseTexts(dir) });
        }
      } catch {
        // A broken manifest is not a package we can name.
      }
    }
    // Only a package's own node_modules can hold more packages; its source folders are not walked.
    const nested = join(dir, "node_modules");
    if (existsSync(nested)) visitModules(nested, depth + 1);
    // In pnpm's store a package's dependencies are linked beside it, in the node_modules that holds it.
    let holder = dirname(realpathSync(dir));
    if (basename(holder).startsWith("@")) holder = dirname(holder);
    if (basename(holder) === "node_modules") visitModules(holder, depth + 1);
  };
  visit(root, 0);
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

function safeDirs(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() || (e.isSymbolicLink() && safeIsDir(join(dir, e.name)))).map((e) => e.name);
  } catch {
    return [];
  }
}

function safeIsDir(p) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Go's module cache path for a module: capital letters become "!" and the lower-case letter. */
function escapeModulePath(path) {
  return path.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`);
}

/**
 * The Go modules built into a binary (`go version -m`), with their license texts from the module
 * cache. Returns [] when Go is not installed or the binary is missing.
 */
export function goModules(binary, run = execFileSync) {
  if (!existsSync(binary)) return [];
  let info;
  let cache;
  try {
    info = run("go", ["version", "-m", binary], { encoding: "utf8" });
    cache = run("go", ["env", "GOMODCACHE"], { encoding: "utf8" }).trim();
  } catch {
    return [];
  }
  const mods = [];
  for (const line of String(info).split("\n")) {
    const f = line.trim().split(/\s+/);
    if (f[0] !== "dep" || f.length < 3) continue;
    const [, path, version] = f;
    mods.push({ name: path, version, license: "", texts: licenseTexts(join(cache, `${escapeModulePath(path)}@${version}`)) });
  }
  return mods;
}

/** The notices file: one section per component, its license text included where it ships one. */
export function renderNotices(components) {
  const head = [
    "Control Rod: third-party software notices",
    "",
    "Control Rod includes the components below. Each is listed with its version and license, followed",
    "by the license and notice text it ships. Control Rod's own license is in LICENSE beside this file;",
    "Electron and Chromium ship their own license files inside the app.",
    "",
  ];
  const body = components.map((c) => {
    const lines = ["=".repeat(78), `${c.name} ${c.version}${c.license ? ` (${c.license})` : ""}`, "=".repeat(78)];
    if (!c.texts.length) lines.push("", "(No license file is included in this component; see its declared license above.)");
    for (const t of c.texts) lines.push("", `--- ${t.file} ---`, "", t.text);
    return lines.join("\n");
  });
  return `${[...head, ...body].join("\n")}\n`;
}

/** Where a packed app keeps its resources, for the platform being packed. */
export function resourcesDir(appOutDir, platformName, productFilename) {
  return platformName === "darwin" || platformName === "mas"
    ? join(appOutDir, `${productFilename}.app`, "Contents", "Resources")
    : join(appOutDir, "resources");
}

/**
 * electron-builder's afterPack hook (it runs before signing): writes licenses/ into the app's
 * resources, holding Control Rod's own LICENSE, NOTICE and THIRD_PARTY_NOTICES.md and a generated
 * THIRD-PARTY-LICENSES.txt for the staged runtime and the daemon.
 */
export async function writeNotices(context) {
  const resources = resourcesDir(context.appOutDir, context.electronPlatformName, context.packager.appInfo.productFilename);
  const runtime = join(resources, "app-runtime");
  const out = join(resources, "licenses");
  mkdirSync(out, { recursive: true });
  for (const f of ["LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md"]) {
    const src = join(repoRoot, f);
    if (existsSync(src)) copyFileSync(src, join(out, f));
  }
  const daemon = join(runtime, "bin", context.electronPlatformName === "win32" ? "controlrod.exe" : "controlrod");
  const components = [...npmPackages(runtime), ...goModules(daemon)];
  writeFileSync(join(out, "THIRD-PARTY-LICENSES.txt"), renderNotices(components));
  console.log(`  license notices: ${components.length} components written to licenses/THIRD-PARTY-LICENSES.txt`);
}
