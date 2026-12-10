#!/usr/bin/env node
/**
 * Builds the public website (site/, Astro + Starlight) into `site/dist/`.
 *
 * The site package copies the app's own fonts, agent marks, Plant art and screenshots in at build
 * time (site/prepare-assets.mjs), so it never loads anything from another host. The base path
 * defaults to /Control-Rod/ for GitHub Pages; pass { base: "/" } (or SITE_BASE=/) for a custom
 * domain or a local preview served from the root.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = resolve(ROOT, "site/dist");

export function buildSite({ base } = {}) {
  const env = { ...process.env };
  if (base) env.SITE_BASE = base;
  execFileSync("pnpm", ["--filter", "@control-rod/site", "run", "build"], { cwd: ROOT, env, stdio: "inherit" });
  if (!existsSync(resolve(DIST, "index.html"))) throw new Error("Site build wrote no site/dist/index.html");
  return DIST;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const out = buildSite();
  console.log(`Built the website -> ${out}`);
}
