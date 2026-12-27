import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const playwrightUrl = process.env.PLAYWRIGHT_PATH
  ? pathToFileURL(process.env.PLAYWRIGHT_PATH).href
  : new URL("../../../../apps/web/node_modules/@playwright/test/index.mjs", import.meta.url).href;
const { chromium } = await import(playwrightUrl);
const base = process.argv[2], codeFile = process.argv[3];
const code = readFileSync(codeFile, "utf8").trim();
const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
const violations = [], consoleCsp = [], failed = [];
await page.addInitScript(() => {
  window.__csp = [];
  document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} | ${e.blockedURI} | ${e.sourceFile}:${e.lineNumber}`));
});
page.on("console", (m) => { if (/content security policy|refused to/i.test(m.text())) consoleCsp.push(m.text()); });
page.on("requestfailed", (r) => failed.push(`${r.url()} ${r.failure()?.errorText}`));
if (process.env.CSP_OVERRIDE) await page.route("**/*", async (route) => {
  if (route.request().resourceType() !== "document") return route.continue();
  const r = await route.fetch();
  await route.fulfill({ response: r, headers: { ...r.headers(), "content-security-policy": process.env.CSP_OVERRIDE } });
});
if (process.env.CSP_OVERRIDE) await page.route("**/*", async (route) => {
  if (route.request().resourceType() !== "document") return route.continue();
  const r = await route.fetch();
  await route.fulfill({ response: r, headers: { ...r.headers(), "content-security-policy": process.env.CSP_OVERRIDE } });
});
const res = await page.goto(base + "/", { waitUntil: "domcontentloaded" });
console.log("document CSP header:", res.headers()["content-security-policy"]);
await page.waitForTimeout(3000);
await page.screenshot({ path: process.argv[4] + "/01-first.png" });
console.log("first page text:", (await page.innerText("body")).slice(0, 300).replace(/\n+/g, " | "));
await page.locator("input").nth(0).fill("Owner");
await page.locator("input").nth(1).fill(code);
await page.getByRole("button", { name: "Register passkey" }).click();
await page.waitForTimeout(4000);
await page.screenshot({ path: process.argv[4] + "/02-after-register.png" });
console.log("after register:", (await page.innerText("body")).slice(0, 160).replace(/\n+/g, " | "));
const routes = ["/", "/inbox", "/plant", "/floor", "/packages", "/registers", "/snapshots", "/today", "/setup", "/workflow", "/agents", "/usage", "/control-room", "/records", "/policies"];
let n = 3;
for (const r of routes) {
  await page.goto(base + r, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  const v = await page.evaluate(() => window.__csp.splice(0));
  console.log(r.padEnd(14), "violations:", v.length, v.slice(0, 3).join(" ;; "), "| text:", (await page.innerText("body")).replace(/\s+/g, " ").slice(0, 70));
  await page.screenshot({ path: `${process.argv[4]}/${String(n++).padStart(2, "0")}-${r.replace(/\//g, "_") || "root"}.png` });
}
await page.goto(base + "/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1500);
await page.evaluate(() => { const el = document.createElement("script"); el.textContent = "window.__x = 1"; document.body.appendChild(el); });
console.log("negative control (injected inline script) violations:", await page.evaluate(() => window.__csp.splice(0)));
console.log("console CSP messages:", consoleCsp.length, consoleCsp.slice(0, 5));
console.log("failed requests:", failed.filter((f) => !/ERR_ABORTED/.test(f)).slice(0, 10));
await browser.close();
process.exit(0);
