import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const playwrightUrl = process.env.PLAYWRIGHT_PATH
  ? pathToFileURL(process.env.PLAYWRIGHT_PATH).href
  : new URL("../../../../apps/web/node_modules/@playwright/test/index.mjs", import.meta.url).href;
const { chromium } = await import(playwrightUrl);
const [base, codeFile, outDir, fixDir] = process.argv.slice(2);
const code = readFileSync(codeFile, "utf8").trim();
const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1300, height: 1000 } });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
const consoleCsp = [], failed = [], tiles = [];
await page.addInitScript(() => {
  window.__csp = [];
  document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} | ${e.blockedURI} | ${e.sourceFile}:${e.lineNumber}`));
});
page.on("console", (m) => { if (/content security policy|refused to/i.test(m.text())) consoleCsp.push(m.text()); });
page.on("requestfailed", (r) => failed.push(`${r.url()} ${r.failure()?.errorText}`));
page.on("request", (r) => { if (/tile\.openstreetmap/.test(r.url())) tiles.push("req"); });
page.on("response", (r) => { if (/tile\.openstreetmap/.test(r.url())) tiles.push(r.status()); });
const fx = (n) => readFileSync(`${fixDir}/${n}`);
const FILES = {
  "styled.docx": ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", fx("styled.docx")],
  "hello.pdf": ["application/pdf", fx("hello.pdf")],
  "sample.ts": ["text/plain; charset=utf-8", fx("sample.ts")],
  "place.geojson": ["application/geo+json", fx("place.geojson")],
};
const digest = (n) => ({ algorithm: "sha256", value: n.padEnd(64, "0").slice(0, 64) });
const view = {
  package: { schema_version: "0.1.0", id: "PK-1", revision: 1, title: "Viewer check", project: "none", mode: "software", status: "in-verification", rigor_mode: "standard", data_lane: "internal", objective: "x", deliverables: [], design_inputs: [], agent_assignment: [], acceptance_criteria: [], verification: {} },
  runs: [], outputs: Object.keys(FILES).map((p) => ({ path: p, digest: digest(p), bytes: 1, media_type: FILES[p][0] })), decisions: [], subject_digest: digest("s"),
};
await page.route(/\/packages\/PK-1$/, (r) => (["fetch", "xhr"].includes(r.request().resourceType()) ? r.fulfill({ json: view }) : r.continue()));
await page.route(/\/packages\/PK-1\/outputs\//, (r) => {
  if (r.request().resourceType() === "document") return r.continue();
  const name = decodeURIComponent(new URL(r.request().url()).pathname.split("/").pop());
  const f = FILES[name];
  return f ? r.fulfill({ status: 200, contentType: f[0], body: f[1], headers: { "content-security-policy": "sandbox; default-src 'none'" } }) : r.continue();
});
if (process.env.CSP_OVERRIDE) await page.route("**/*", async (route) => {
  if (route.request().resourceType() !== "document") return route.fallback();
  const r = await route.fetch();
  await route.fulfill({ response: r, headers: { ...r.headers(), "content-security-policy": process.env.CSP_OVERRIDE } });
});
const res = await page.goto(base + "/", { waitUntil: "domcontentloaded" });
console.log("document CSP header:", res.headers()["content-security-policy"]);
await page.waitForTimeout(2500);
await page.locator("input").nth(0).fill("Owner");
await page.locator("input").nth(1).fill(code);
await page.getByRole("button", { name: "Register passkey" }).click();
await page.waitForTimeout(4000);
await page.goto(base + "/packages/PK-1", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(3000);
console.log("page text:", (await page.innerText("body")).replace(/\s+/g, " ").slice(0, 200));
const buttons = page.getByRole("button", { name: "Preview" });
const n = await buttons.count();
console.log("preview buttons:", n);
for (let i = 0; i < n; i++) await buttons.first().click();
const tileBtn = page.getByRole("button", { name: /Load map tiles/ });
await tileBtn.first().scrollIntoViewIfNeeded();
await tileBtn.first().click({ timeout: 15000 });
await page.waitForTimeout(8000);
const tag = process.env.TAG ?? "new";
const items = page.locator("li.output");
for (let i = 0; i < (await items.count()); i++) {
  await items.nth(i).scrollIntoViewIfNeeded();
  await page.waitForTimeout(2500);
  await items.nth(i).screenshot({ path: `${outDir}/${tag}-${i + 1}-${["docx", "pdf", "code", "map"][i]}.png` });
}
const checks = await page.evaluate(() => {
  const q = (s) => document.querySelector(s);
  const docx = q(".docx-view");
  const h = docx?.querySelector("p, h1, [class*='Heading']");
  const heading = (() => {
    const w = document.createTreeWalker(docx ?? document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (n.textContent.trim() === "Styled heading") return n.parentElement;
    return null;
  })();
  return {
    docxText: docx?.innerText?.slice(0, 80),
    docxStyleElements: docx?.querySelectorAll("style").length,
    docxHeadingColor: heading ? getComputedStyle(heading).color : null,
    docxHeadingSize: heading ? getComputedStyle(heading).fontSize : null,
    pdfCanvases: document.querySelectorAll("canvas").length,
    pdfTextLayer: document.querySelector(".react-pdf__Page__textContent")?.textContent?.slice(0, 40) ?? null,
    codeTokens: document.querySelectorAll("pre code span[style], .shiki span[style], pre span[style]").length,
    leafletTiles: document.querySelectorAll(".leaflet-tile").length, leafletTilesLoaded: document.querySelectorAll(".leaflet-tile-loaded").length,
    leafletMap: Boolean(document.querySelector(".leaflet-container")),
  };
});
console.log("map header:", await page.locator(".geomap").first().locator("xpath=..").innerText().catch((e) => String(e)));
console.log("viewer checks:", JSON.stringify(checks));
console.log("tile responses:", JSON.stringify(tiles.slice(0, 6)), "count", tiles.length);
const violations = await page.evaluate(() => window.__csp.splice(0));
console.log("violations:", JSON.stringify(violations));
console.log("console CSP messages:", consoleCsp.length, consoleCsp.slice(0, 5));
console.log("failed requests:", failed.filter((f) => !/ERR_ABORTED/.test(f)).slice(0, 10));
// Assertions. EXPECT=new: the policy in force, nothing may be blocked and every viewer must have drawn.
// EXPECT=old: the negative control under the earlier policy, which must raise violations.
const expectMode = process.env.EXPECT ?? "new";
const fails = [];
const need = (ok, what) => { if (!ok) fails.push(what); };
need(checks.docxText?.includes("Styled heading"), "DOCX text drawn");
need(checks.pdfCanvases > 0 && checks.pdfTextLayer?.includes("Hello PDF viewer"), "PDF drawn");
need(checks.codeTokens > 0, "code tokens drawn");
need(checks.leafletMap, "map drawn");
if (expectMode === "new") {
  need(checks.docxHeadingColor === "rgb(192, 0, 0)", `DOCX heading style applied (got ${checks.docxHeadingColor})`);
  need(checks.leafletTilesLoaded > 0, "map tiles loaded");
  need(violations.length === 0, `no CSP violations (got ${violations.length})`);
  need(consoleCsp.length === 0, "no CSP console messages");
} else {
  need(violations.length > 0, "negative control raised CSP violations");
}
console.log(fails.length ? `ASSERT FAIL (${expectMode}): ${fails.join("; ")}` : `ASSERT OK (${expectMode})`);
await browser.close();
process.exit(fails.length ? 1 : 0);
