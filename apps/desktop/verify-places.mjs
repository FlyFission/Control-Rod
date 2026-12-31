// Opens every place of a running Control Rod in Chromium, on a fresh machine, and fails when one does
// not load: an uncaught error, a console error, a failed request, or the shell's error panel. The
// release proof runs it against the installed app (.github/workflows/desktop-installers.yml,
// installed-linux); the live suite runs the same list against a stack built from source
// (apps/web/e2e/live/every-place.spec.ts).
//
//   node verify-places.mjs <base url> <Control Rod home> [screenshot dir]
// Needs the `playwright` package and its Chromium.

import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const PLACES = ["/", "/today", "/inbox", "/plant", "/control-room", "/packages", "/registers", "/snapshots",
  "/setup", "/workflow", "/agents", "/usage", "/decisions", "/records", "/policies", "/floor"];

export const ERROR_PANEL = /could not be shown|stopped answering|something went wrong|unexpected application error/i;

async function main([base, home, shots]) {
  if (!base || !home) {
    console.error("usage: node verify-places.mjs <base url> <Control Rod home> [screenshot dir]");
    return 2;
  }
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const problems = [];
  let where = "first run";
  page.on("pageerror", (e) => problems.push(`${where}: uncaught ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") problems.push(`${where}: console ${m.text()}`); });
  page.on("response", (r) => { if (r.status() >= 400) problems.push(`${where}: ${r.status()} ${r.request().method()} ${r.url()}`); });
  // A request cut short by leaving the page (net::ERR_ABORTED) is not a failure.
  page.on("requestfailed", (r) => {
    const why = r.failure()?.errorText ?? "";
    if (!why.includes("ERR_ABORTED")) problems.push(`${where}: failed ${r.method()} ${r.url()} ${why}`);
  });
  if (shots) mkdirSync(shots, { recursive: true });

  try {
    await firstRun(page, base, home);
  } catch (e) {
    if (shots) await page.screenshot({ path: join(shots, "first-run-failed.png") });
    console.error(`First run did not finish. The page said:\n${(await page.locator("body").innerText()).slice(0, 2000)}`);
    for (const p of problems) console.error(p);
    await browser.close();
    throw e;
  }

  for (const path of PLACES) {
    where = path;
    await page.goto(base + path);
    await page.waitForLoadState("networkidle");
    if ((await page.getByText(ERROR_PANEL).count()) > 0) problems.push(`${path}: the error panel is showing`);
    if (shots) await page.screenshot({ path: join(shots, `${path === "/" ? "board" : path.slice(1)}.png`) });
    console.log(`${path}: opened`);
  }
  await browser.close();
  for (const p of problems) console.error(p);
  console.log(problems.length === 0 ? `All ${PLACES.length} places open.` : `${problems.length} problem(s).`);
  return problems.length === 0 ? 0 : 1;
}

/** First run: a name and the setup code the first start wrote to Control Rod's folder. */
async function firstRun(page, base, home) {
  await page.goto(base + "/");
  await page.getByRole("heading", { name: "Set up Control Rod" }).waitFor({ timeout: 60000 });
  await page.getByRole("textbox", { name: "Your name" }).fill("Release check");
  const code = page.getByRole("textbox", { name: "Setup code" });
  if (await code.isVisible().catch(() => false)) await code.fill(readFileSync(join(home, "setup-code"), "utf8").trim());
  await page.getByRole("button", { name: /^(Start|Continue)$/ }).click();
  await page.getByRole("heading", { name: "Set up Control Rod" }).waitFor({ state: "hidden", timeout: 60000 });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(process.argv.slice(2));
}
