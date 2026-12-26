// Which Node.js runs Control Rod from a source checkout, in one place.
//
// The floor is the checkout's own package.json "engines.node" (a test keeps it at or above every
// dependency's, so pnpm's engine-strict install never refuses a Node that passed this check).
// mise.toml names the exact versions CI and contributors use. When the Node at hand is below the
// floor and mise is installed, mise installs the pinned versions and they are used; otherwise the
// message says what to install. `controlrod update` runs this against the version it is about to
// install, before it stops anything, so a too-old Node never leaves Control Rod stopped.
import { existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";

const parts = (v) => String(v).replace(/^v/, "").split(".").map((n) => Number.parseInt(n, 10) || 0);

/** have >= floor, comparing major.minor.patch. */
export function atLeast(have, floor) {
  const a = parts(have);
  const b = parts(floor);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

/** The floor from package.json text: its engines.node must be a plain ">=X.Y.Z". */
export function nodeFloor(packageJson) {
  const spec = JSON.parse(packageJson).engines?.node ?? "";
  const m = /^>=\s*v?(\d+\.\d+\.\d+)$/.exec(spec.trim());
  if (!m) throw new Error(`package.json engines.node must be ">=X.Y.Z" (found "${spec}")`);
  return m[1];
}

/** The pinned node and pnpm versions from mise.toml text (either may be missing). */
export function misePins(text = "") {
  const pin = (tool) => new RegExp(`^${tool}\\s*=\\s*"([^"]+)"`, "m").exec(text)?.[1];
  return { node: pin("node"), pnpm: pin("pnpm") };
}

/** mise on PATH, or where its installer puts it. */
export function findMise(env = process.env, exists = existsSync) {
  for (const dir of (env.PATH ?? "").split(delimiter)) if (dir && exists(join(dir, "mise"))) return join(dir, "mise");
  const own = join(env.HOME ?? homedir(), ".local", "bin", "mise");
  return exists(own) ? own : null;
}

/**
 * The Node (and PATH) to run the checkout with.
 * read(path): a checkout file's text, or "" when missing. have: the running Node's version.
 * run(cmd, args, opts): resolves like spawnSync ({ status, stdout }); asynchronous, so the update lock
 * keeps being refreshed through a slow mise download. log: progress lines for the person.
 * Returns { ok: true, node, env } or { ok: false, message }.
 */
export async function chooseNode({ read, have, node, env, mise, run, log = () => undefined, me = "controlrod" }) {
  const floor = nodeFloor(read("package.json"));
  if (atLeast(have, floor)) return { ok: true, node, env };
  const pins = misePins(read("mise.toml"));
  // The pinned version, unless the pin itself is below the floor.
  const want = pins.node && atLeast(pins.node, floor) ? pins.node : floor;
  const tooOld = `Control Rod needs Node.js ${floor} or later; this terminal has ${have}.`;
  if (!mise) {
    return {
      ok: false,
      message: `${tooOld}\nInstall Node.js ${want} (https://nodejs.org, or \`mise install node@${want}\`), then run \`${me} update\` again.`,
    };
  }
  const tools = [`node@${want}`, ...(pins.pnpm ? [`pnpm@${pins.pnpm}`] : [])];
  log(`${tooOld} Installing ${tools.join(" and ")} with mise...`);
  // Outside the checkout, so mise never stops to ask whether to trust its mise.toml.
  const opts = { cwd: tmpdir(), env, encoding: "utf8" };
  const failed = (what) => ({
    ok: false,
    message: `${tooOld}\nmise could not ${what}. Install Node.js ${want} yourself, then run \`${me} update\` again.`,
  });
  if ((await run(mise, ["install", ...tools], { ...opts, stdio: ["ignore", "inherit", "inherit"] })).status !== 0) return failed(`install ${tools.join(" and ")}`);
  const got = await run(mise, ["exec", ...tools, "--", "node", "-e", "process.stdout.write(process.execPath + '\\n' + process.env.PATH)"], opts);
  const [path, PATH] = (got.status === 0 ? got.stdout : "").split("\n");
  const version = path ? await run(path, ["-p", "process.versions.node"], opts) : null;
  if (!version || version.status !== 0 || !atLeast(version.stdout.trim(), floor)) return failed(`provide Node.js ${floor} or later`);
  return { ok: true, node: path, env: { ...env, PATH } };
}
