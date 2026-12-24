#!/usr/bin/env node
/**
 * Copies the app's own art, fonts, agent marks and screenshots into `public/shared/`, and writes
 * `src/generated/facts.json` with every number the site shows. Nothing here is typed by hand:
 * token counts come from packs/nuclear-grade (measured by scripts/measure-briefs.mjs), and the
 * download links come from the newest GitHub release when it can be read at build time.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pickInstallers } from "./release-assets.mjs";

const SITE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SITE, "..");
const SHARED = resolve(SITE, "public/shared");
const GENERATED = resolve(SITE, "src/generated");
const REPO = "FlyFission/Control-Rod";

const copies = [
  ["apps/web/public/agent-marks", "agent-marks"],
  ["apps/web/public/favicon.svg", "favicon.svg"],
  ["apps/web/public/plant/base.webp", "plant/base.webp"],
  ["apps/web/public/plant/base-1440.webp", "plant/base-1440.webp"],
  ["apps/web/public/plant/core-healthy.webp", "plant/core-healthy.webp"],
  ["apps/web/public/plant/core-tripped.webp", "plant/core-tripped.webp"],
  ["docs/assets/readme/app/board.png", "app/board.png"],
  ["docs/assets/readme/app/workflow.png", "app/workflow.png"],
  ["docs/assets/readme/app/control-room.png", "app/control-room.png"],
  ["docs/assets/readme/app/inbox.png", "app/inbox.png"],
  ["docs/assets/readme/app/office.png", "app/office.png"],
];

function readJson(rel) {
  return JSON.parse(readFileSync(resolve(ROOT, rel), "utf8"));
}

/** The seven Core skills, with their one-line summaries, read from the generated pack. */
function coreSkills() {
  const md = readFileSync(resolve(ROOT, "packs/nuclear-grade/core.md"), "utf8");
  const out = [];
  const re = /^## ([a-z-]+)\n\n([^\n]+)/gm;
  let m;
  while ((m = re.exec(md)) !== null) out.push({ id: m[1], summary: m[2].split(". ")[0].replace(/\.$/, "") + "." });
  return out;
}

function githubHeaders() {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "control-rod-site-build" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return headers;
}

async function githubJson(path) {
  const url = `https://api.github.com/${path}`;
  const headers = githubHeaders();
  let res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  if (res.status === 401 && headers.Authorization) {
    // The repo is public: a stale token should not cost the page its links.
    delete headers.Authorization;
    res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  }
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return res.json();
}

/** Star count for the GitHub button, or null when it cannot be read. */
async function stars() {
  try {
    const repo = await githubJson(`repos/${REPO}`);
    return typeof repo.stargazers_count === "number" ? repo.stargazers_count : null;
  } catch {
    return null;
  }
}

async function latestRelease() {
  const fallback = { tag: null, name: null, page: `https://github.com/${REPO}/releases/latest`, files: pickInstallers([]) };
  try {
    const rel = await githubJson(`repos/${REPO}/releases/latest`);
    return {
      tag: rel.tag_name ?? null,
      name: rel.name ?? null,
      page: rel.html_url ?? fallback.page,
      files: pickInstallers(rel.assets ?? []),
    };
  } catch (err) {
    console.warn(`prepare-assets: could not read the latest release (${err.message}); download buttons link to the releases page.`);
    return fallback;
  }
}

export async function prepareAssets() {
  rmSync(SHARED, { recursive: true, force: true });
  for (const [from, to] of copies) {
    const src = resolve(ROOT, from);
    if (!existsSync(src)) throw new Error(`Missing site asset: ${from}`);
    const dest = resolve(SHARED, to);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(src, dest, { recursive: true, dereference: true });
  }

  // The one-line installer, served at <site>/install.sh: `curl -fsSL .../install.sh | sh`.
  cpSync(resolve(ROOT, "scripts/install.sh"), resolve(SITE, "public/install.sh"));

  // Fonts also go next to the CSS, so the bundler serves them under whatever base the site uses.
  rmSync(resolve(GENERATED, "fonts"), { recursive: true, force: true });
  mkdirSync(GENERATED, { recursive: true });
  cpSync(resolve(ROOT, "apps/web/public/fonts"), resolve(GENERATED, "fonts"), { recursive: true, dereference: true });

  const budgets = readJson("packs/nuclear-grade/budgets.json");
  const manifest = readJson("packs/nuclear-grade/manifest.json");
  const plant = readJson("apps/web/public/plant/manifest.json");
  const light = budgets.briefs.map((b) => b.light.tokens);
  const nuclear = budgets.briefs.map((b) => b.nuclear.tokens);

  const facts = {
    release: await latestRelease(),
    stars: await stars(),
    repo: `https://github.com/${REPO}`,
    method: {
      upstream: manifest.upstream,
      commit: manifest.commit,
      license: manifest.license,
      coreTokens: manifest.core.tokens,
      core: coreSkills(),
      clusters: Object.entries(manifest.clusters).map(([id, c]) => ({ id, skills: c.skills.length, tokens: c.tokens })),
      referenceCount: readdirSync(resolve(ROOT, "packs/nuclear-grade/reference"), { withFileTypes: true }).filter((d) => d.isDirectory()).length,
      briefs: {
        lightMax: Math.max(...light),
        nuclearMin: Math.min(...nuclear),
        nuclearMax: Math.max(...nuclear),
        measuredBy: budgets.generated_by,
      },
    },
    plant: { canvas: plant.canvas, coreCrop: plant.core.crop },
  };
  mkdirSync(GENERATED, { recursive: true });
  writeFileSync(resolve(GENERATED, "facts.json"), JSON.stringify(facts, null, 2) + "\n");
  return facts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const facts = await prepareAssets();
  console.log(`prepare-assets: shared assets copied; release ${facts.release.tag ?? "(not read)"}.`);
}
