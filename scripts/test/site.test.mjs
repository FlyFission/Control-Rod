import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test, { before } from "node:test";
import { buildSite } from "../build-site.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const CLAIMS = [
  /runs? in (?:a|its own) sandbox/gi,
  /sandbox(?:es)? limits?/gi,
  /sandboxed runs?/gi,
  /fully air[- ]?gapped/gi,
  /air[- ]?gapped/gi,
  /tamper[- ]?proof/gi,
  /independently witnessed/gi,
  /\bcertified\b/gi,
  /\bcompliant\b/gi,
  /\bguarantee[sd]?\b/gi,
];
const QUALIFIERS = /\b(?:not|no|never|planned|designed to|will|until|future|roadmap|aims? to|intended|zero)\b/i;

function unqualifiedClaims(text) {
  const sentences = text.match(/[^.!?\n]+[.!?]?/g) || [];
  const findings = [];
  for (const s of sentences) {
    for (const pattern of CLAIMS) {
      pattern.lastIndex = 0;
      let m;
      while ((m = pattern.exec(s)) !== null) {
        const win = s.slice(Math.max(0, m.index - 120), m.index + m[0].length + 20);
        if (!QUALIFIERS.test(win)) {
          findings.push(`${m[0]} in: ${s.trim()}`);
        }
      }
    }
  }
  return findings;
}

function remoteAssetUrls(text) {
  const hits = [];
  const re = /(?:src|href)\s*=\s*["']([^"']+)["']|url\(\s*["']?([^"')]+)|@import\s+["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const raw = (m[1] || m[2] || m[3] || "").trim();
    // Anchor links (<a href="https://github.com/...">) are navigation, whereas asset loads
    // (<link>, <script>, <img>, CSS url(), @import) must never hit another host.
    const full = m[0];
    const isAnchor = /^href\s*=/i.test(full) && !/\.(?:css|woff2?|js|png|svg|webp|ico)$/i.test(raw);
    if (!isAnchor && /^(?:https?:)?\/\//i.test(raw) && !raw.includes("www.w3.org")) {
      hits.push(raw);
    }
  }
  return hits;
}

const BASE = "/Control-Rod/";
let dist;

before(() => {
  dist = buildSite({ base: BASE });
});

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = resolve(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const PAGES = [
  "index.html",
  "download/index.html",
  "method/index.html",
  "docs/install/index.html",
  "docs/install-ubuntu/index.html",
  "docs/install-windows/index.html",
  "docs/first-card/index.html",
  "docs/council/index.html",
  "docs/check-ins/index.html",
  "docs/deeper/index.html",
  "docs/faq/index.html",
  "docs/scram/index.html",
  "docs/updating/index.html",
];

function visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ");
}

test("the build writes every page and the app's own art, fonts and agent marks", () => {
  for (const rel of [
    ...PAGES,
    "og.jpg",
    "shared/favicon.svg",
    "shared/agent-marks/LICENSE",
    "shared/agent-marks/claude.svg",
    "shared/agent-marks/codex.svg",
    "shared/agent-marks/agy.svg",
    "shared/agent-marks/grok.svg",
    "shared/plant/base.webp",
    "shared/plant/core-healthy.webp",
    "shared/plant/core-tripped.webp",
    "shared/app/board.png",
  ]) {
    assert.equal(existsSync(resolve(dist, rel)), true, `Expected ${rel} in site/dist`);
  }
  const fonts = walk(dist).filter((f) => f.endsWith(".woff2"));
  assert.equal(fonts.some((f) => /InterVariable/.test(f)), true, "Inter is bundled with the site");
});

test("no page or stylesheet loads a font, script or image from another host", () => {
  for (const file of walk(dist).filter((f) => /\.(html|css)$/.test(f))) {
    assert.deepEqual(remoteAssetUrls(readFileSync(file, "utf8")), [], `Remote asset in ${file}`);
  }
});

test("every link and image inside the site resolves to a built file", () => {
  for (const page of PAGES) {
    const html = readFileSync(resolve(dist, page), "utf8");
    for (const m of html.matchAll(/(?:href|src)="([^"#?]+)/g)) {
      const url = m[1];
      if (!url.startsWith(BASE)) continue;
      let rel = url.slice(BASE.length);
      if (rel === "" || rel.endsWith("/")) rel += "index.html";
      assert.equal(existsSync(resolve(dist, rel)), true, `${page} points at ${url}, which was not built`);
    }
  }
});

test("site wording and the quickstart doc pass Control Rod's public-claims rules", () => {
  for (const page of PAGES) {
    const text = visibleText(readFileSync(resolve(dist, page), "utf8"));
    assert.deepEqual(unqualifiedClaims(text), [], `Unqualified public claim in site/dist/${page}`);
  }
  for (const rel of ["docs/quickstart-check.md", "README.md"]) {
    const content = readFileSync(resolve(ROOT, rel), "utf8");
    assert.deepEqual(unqualifiedClaims(content), [], `Unqualified public claim in ${rel}`);
  }
});

test("pages have one h1, a description, unique ids, and the landing page carries the notices", () => {
  for (const page of PAGES) {
    const html = readFileSync(resolve(dist, page), "utf8");
    assert.equal((html.match(/<h1\b/gi) || []).length, 1, `Expected exactly one <h1> in ${page}`);
    assert.match(html, /<meta\s+name="description"/i, `No description in ${page}`);
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    const dupes = ids.filter((id, idx) => ids.indexOf(id) !== idx);
    assert.deepEqual(dupes, [], `Duplicate ids in ${page}: ${dupes.join(", ")}`);
  }
  const home = readFileSync(resolve(dist, "index.html"), "utf8");
  assert.match(home, /not affiliated with/i);
  assert.match(home, /agent-marks\/LICENSE/);
  assert.match(home, /shown with sample data/i);
});

test("the method page shows token counts read from the measured budgets, not typed numbers", () => {
  const budgets = JSON.parse(readFileSync(resolve(ROOT, "packs/nuclear-grade/budgets.json"), "utf8"));
  const fmt = (n) => n.toLocaleString("en-US");
  const html = readFileSync(resolve(dist, "method/index.html"), "utf8");
  assert.match(html, new RegExp(fmt(Math.max(...budgets.briefs.map((b) => b.light.tokens)))));
  assert.match(html, new RegExp(fmt(Math.min(...budgets.briefs.map((b) => b.nuclear.tokens)))));
  assert.match(html, new RegExp(fmt(Math.max(...budgets.briefs.map((b) => b.nuclear.tokens)))));
});
