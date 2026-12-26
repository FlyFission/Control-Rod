/**
 * Phase 3 exit checks (plan Phase 3; specification Q-8 and Q-10). Every place, the case view and the
 * open command palette, against recorded fixtures standing in for the control plane: axe WCAG 2.2 AA,
 * a keyboard journey, reflow at 320 CSS pixels, and the case view with 1,000 run events (set
 * PHASE3_BIG=1). Results are printed and recorded in
 * .nuclear/changes/workbench-ontology/evidence/phase3/exit-checks.md.
 * Run: pnpm exec playwright test e2e/phase3-exit.spec.ts --project=chromium --reporter=list
 */
import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { json, mockApi } from "./mock-api.js";

test.beforeEach(async ({ page }) => {
  await mockApi(page);
});

// Today, Board and Terminals daily; the rest under More; Control room is the top bar's button.
const EXPECTED_NAV_LABELS = ["Today", "Board", "Terminals", "Inbox", "Plant", "Usage", "Setup", "Agents roster", "Workflow", "Policies", "All cards", "Registers", "Snapshots", "Records", "Control room"];
const PLACES = ["inbox", "plant", "packages", "registers", "snapshots", "agents", "usage", "records", "policies", "packages/WP-0007/case"];
test("accessibility: no WCAG 2.2 AA violations on any place, the case view or the open palette", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium");
  await page.addInitScript(() => window.localStorage.setItem("cr.lastSeenSeq:ben", "100"));
  const report: string[] = [];
  for (const place of PLACES) {
    await page.goto(`/${place}`);
    await page.waitForTimeout(700);
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).exclude(".floor-scene").analyze();
    for (const v of r.violations) report.push(`${place}: ${v.id} (${v.impact}) ${v.nodes.length} nodes: ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`);
  }
  await page.goto("/inbox");
  await page.waitForTimeout(500);
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox").fill("pin");
  const pal = await new AxeBuilder({ page }).include(".palette").withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  for (const v of pal.violations) report.push(`palette: ${v.id} (${v.impact}) ${v.nodes.length}`);
  console.log("AXE " + (report.length ? report.join("\nAXE ") : "no violations"));
  expect(report).toEqual([]);
});

test("keyboard: skip link, every place, palette open, choose and return", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium");
  await page.goto("/inbox");
  await page.waitForTimeout(500);
  // Expand any collapsed nav groups so all places participate in sequential Tab traversal.
  // The live locator shrinks after each click, so open the first collapsed group until none is left.
  const collapsedGroups = page.locator('.places-group-toggle[aria-expanded="false"]');
  while ((await collapsedGroups.count()) > 0) await collapsedGroups.first().click();
  // The clicks moved focus. The open groups are remembered, so loading the page again starts Tab from the top.
  await page.goto("about:blank");
  await page.goto("/inbox");
  await page.waitForTimeout(500);
  await page.keyboard.press("Tab");
  const first = await page.evaluate(() => document.activeElement?.textContent?.trim());
  const stops: string[] = [first ?? ""];
  for (let i = 0; i < 45; i++) {
    await page.keyboard.press("Tab");
    stops.push(await page.evaluate(() => (document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent || "").trim().slice(0, 30)));
  }
  console.log("TAB " + stops.join(" > "));
  expect(stops[0]).toBe("Skip to content");
  // A literal list on purpose: reading the app's own export would let a removed place pass unnoticed.
  for (const label of EXPECTED_NAV_LABELS) expect(stops.some((s) => s.startsWith(label))).toBe(true);
  await page.keyboard.press("Control+k");
  await page.keyboard.type("roster");
  await page.keyboard.press("Enter");
  await page.waitForURL("**/agents");
  console.log("PALETTE navigated to " + new URL(page.url()).pathname);
  expect(new URL(page.url()).pathname).toBe("/agents");
  await expect(page.getByRole("heading", { level: 1, name: "Agents roster" })).toBeVisible();
});

test("reflow at 320 CSS px: no horizontal scrolling on any place", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium");
  await page.setViewportSize({ width: 320, height: 720 });
  const bad: string[] = [];
  for (const place of PLACES) {
    await page.goto(`/${place}`);
    await page.waitForTimeout(500);
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    if (sw > 320) bad.push(`${place}=${sw}`);
  }
  console.log("REFLOW " + (bad.length ? bad.join(" ") : "all fit"));
  expect(bad).toEqual([]);
});

test("phone: project switching and New project stay in view at 320 CSS px, even with a long project name", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium");
  const long = { id: "p-long", name: "Northfield substation relay coordination and protection study, phase two", mode: "software", status: "active",
    repo: "org/northfield-substation-relay-coordination-study", repoStrategy: "worktree", workspaceRoot: "/tmp/x", lane: "internal",
    author: { runtime: "claude", model: "default" }, checker: { runtime: "codex", model: "default" }, createdAt: new Date().toISOString() };
  await page.route("**/workspace/projects", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([long]) }));
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/inbox");
  await page.waitForTimeout(500);
  const projectSelect = page.getByRole("combobox", { name: "Project" });
  await expect(projectSelect.locator("option", { hasText: /^All / })).toHaveCount(1);
  await expect(projectSelect.locator("option", { hasText: /Northfield/ })).toHaveCount(1);
  // Show the long name in the closed control, so the measurement below covers it.
  const longName = (await projectSelect.locator("option", { hasText: /Northfield/ }).textContent())!;
  await projectSelect.selectOption({ label: longName });
  await expect(projectSelect.locator("option:checked")).toHaveText(longName);
  // On a phone, New project lives in the More sheet, opened from the bottom bar.
  await page.getByRole("button", { name: "More" }).click();
  const controls = [projectSelect, page.getByRole("button", { name: "New project" })];
  for (const c of controls) {
    await expect(c).toBeVisible();
    const box = (await c.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("case view interactive with 1,000 events", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium" || !process.env.PHASE3_BIG);
  const t0 = Date.now();
  await page.goto("/packages/WP-0007/case");
  await page.getByText("Read: src/file-998.ts").waitFor();
  const ms = Date.now() - t0;
  const t1 = Date.now();
  await page.getByRole("button", { name: /Show all 500 steps/ }).click();
  await page.getByText("Read: src/file-0.ts").waitFor();
  const all = Date.now() - t1;
  console.log(`PERF first story view ${ms} ms; show all 500 steps ${all} ms`);
  // Specification Q-10: first meaningful view under 1.5 s.
  expect(ms).toBeLessThan(1500);
  expect(all).toBeLessThan(1500);
});

test("an invitation link survives routing, and leaves the address before anything else happens", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium");
  await page.route("**/auth/session", (r) => r.fulfill(json({ registered: true, signed_in: false })));
  await page.goto("/#invitation=tok_e2e");
  await expect(page.getByRole("heading", { name: "Accept your invitation" })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  // Nothing about it is kept in the history entry either.
  expect(await page.evaluate(() => window.location.href.includes("tok_e2e"))).toBe(false);
});
