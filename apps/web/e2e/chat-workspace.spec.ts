import { expect, test, type Page } from "@playwright/test";
import { connectedStream, json, mockApi, noPlaces } from "./mock-api.js";

async function prepare(page: Page, returning: boolean) {
  await mockApi(page);
  await connectedStream(page);
  const writes: string[] = [];
  await page.addInitScript(returning => {
    if (returning) {
      localStorage.setItem("cr.mode", "capital-projects");
      localStorage.setItem("cr.active-project:ben", "plant-a");
      localStorage.setItem("cr.projects.v1:ben", JSON.stringify([{ id: "plant-a", name: "Plant A", mode: "capital-projects" }]));
      localStorage.setItem('cr.resume:["ben","capital-projects","plant-a"]', "t");
      localStorage.setItem('cr.resume:["ben","capital-projects","plant-a"]:t', "WP-0007");
    }
  }, returning);
  await page.route("**/*", async route => {
    const req = route.request();
    if (req.resourceType() === "document") {
      const response = await route.fetch();
      return route.fulfill({ response, body: (await response.text()).replace("<head>", '<head><meta name="controlrod-chat" content="enabled">') });
    }
    const p = new URL(req.url()).pathname;
    if (p.endsWith("/place")) return route.fulfill(noPlaces);
    if (req.method() === "POST") writes.push(p);
    if (p === "/workspace/projects") return route.fulfill(json(returning ? [
      { id: "plant-a", name: "Plant A", mode: "capital-projects" },
      { id: "plant-b", name: "Plant B", mode: "capital-projects" },
    ] : []));
    if (p === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "Local", challenge: false }));
    if (p === "/chat/threads") return route.fulfill(json({ threads: [{ id: "t", title: "Check the pump curve against the duty point" }] }));
    if (p === "/chat/threads/t") return route.fulfill(json({ id: "t", turns: [{ state: "completed", turnId: "previous" }] }));
    return route.fallback();
  });
  return writes;
}

// CI verifies semantics. Use a dedicated idle worker for the wall-clock budget.
async function measure(page: Page, action: string) {
  const ms = await page.evaluate(() => Math.round(performance.now()));
  console.log(JSON.stringify({ action, width: page.viewportSize()?.width, ms }));
  if (process.env.WORKSPACE_BENCH === "1") expect(ms).toBeLessThan(5000);
}

for (const width of [1440, 390]) {
  test("first usable question at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const writes = await prepare(page, false);
    await page.goto("/?launch=1");
    await expect(page.getByRole("textbox", { name: "Message" })).toBeEditable();
    const starter = page.getByRole("button", { name: /heat exchanger pinch/ });
    await expect(starter).toBeInViewport({ ratio: 1 });
    await measure(page, "first-question-ready");
    await starter.click();
    await expect(page.getByRole("button", { name: "Send ↑" })).toBeEnabled();
    await measure(page, "first-question-drafted");
    expect(writes).toEqual([]);
  });

  test("return to the right decision at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const writes = await prepare(page, true);
    await page.goto("/?launch=1");
    const home = page.getByRole("region", { name: "Continue working" });
    const task = home.getByRole("link", { name: /WP-0007/ });
    await expect(task.getByText("Pump skid P-101 datasheet")).toBeInViewport({ ratio: 1 });
    await expect(task.getByText("Needs approval")).toBeInViewport({ ratio: 1 });
    await expect(task.getByText(/Waiting on you since/)).toBeVisible();
    await expect(task.getByText("Pre-check passed. Inspect the evidence before deciding.")).toBeInViewport({ ratio: 1 });
    await expect(task.getByText(/Review work/)).toBeInViewport({ ratio: 1 });
    await expect(home.getByRole("button", { name: /Continue chat · WP-0007/ })).toBeInViewport({ ratio: 1 });
    await expect(home.getByText(/1 other task in this project/)).toBeVisible();
    if (width === 390) await expect(page.getByRole("link", { name: "3 in Inbox" })).toBeInViewport({ ratio: 1 });
    await measure(page, "decision-ready");
    await task.click();
    await expect(page.getByRole("link", { name: /Open the full case/ })).toBeVisible();
    await measure(page, "review-open");
    if (width < 1000) await page.keyboard.press("Escape");
    await home.getByLabel("Workspace project").selectOption("plant-b");
    await expect(home).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Open the full case/ })).toHaveCount(0);
    await expect(page.getByText("Needs approval")).toHaveCount(0);
    await page.getByLabel("Workspace project").selectOption("plant-a");
    await expect(task).toBeVisible();
    expect(writes).toEqual([]);
    await page.screenshot({ path: test.info().outputPath("workspace.png") });
    await page.setViewportSize({ width: 390, height: 667 });
    await expect(task.getByText("Needs approval")).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => window.dispatchEvent(new Event("test-drop")));
    await expect(task.getByText("Status unavailable")).toBeVisible();
    await expect(task.getByText(/Review work/)).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Inbox", exact: true })).toBeVisible();
    await expect(page.getByText("3 in Inbox")).toHaveCount(0);
  });
}

test("a failed Inbox refresh hides the cached count while the stream stays live", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const writes = await prepare(page, true);
  await page.goto("/?launch=1");
  await expect(page.getByRole("link", { name: "3 in Inbox" })).toBeInViewport({ ratio: 1 });
  let attempts = 0;
  await page.route("**/inbox", route => {
    attempts++;
    return route.fulfill({ status: 503, json: { message: "Unavailable" } });
  });
  // Age the cached query past its freshness window, then simulate returning to the tab.
  await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now() + 10000)));
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("link", { name: "Inbox", exact: true })).toBeVisible();
  expect(attempts).toBeGreaterThan(0);
  await expect(page.getByText("3 in Inbox")).toHaveCount(0);
  await expect(page.getByText("Not live")).toHaveCount(0);
  expect(writes).toEqual([]);
});

for (const width of [1440, 390, 320]) test("the linked task warns on changed evidence and hides stale details at " + width, async ({ page }) => {
  await page.setViewportSize({ width, height: width === 320 ? 640 : 880 });
  const writes = await prepare(page, true);
  let digest = "a";
  await page.route("**/inbox", route => route.fulfill(json({
    items: [{ kind: "accept", package_id: "WP-0007", package_revision: 1,
      title: "Check the pump", detail: "Confirm the pump curve before approval.",
      since: "2026-01-01T00:00:00Z", risk: { rank: 2, label: "Check" },
      subject_digest: { algorithm: "sha256", value: digest.repeat(64) },
      href: { to: "/packages/$id", id: "WP-0007", hash: "decide" } }],
    waiting_on_others: [],
  })));
  await page.route("**/chat/threads/t", route => route.fulfill(json({ id: "t", turns: [{
    turnId: "previous", state: "completed", question: "What needs a second look?", model: "Local",
    answer: "Check the assumptions against the design basis.", citations: [],
  }] })));
  await page.goto("/chat/t");
  const task = page.getByRole("link", { name: /WP-0007/ });
  await expect(task).toContainText("Needs approval");
  await expect(task).toContainText("Rev 1");
  await task.click();
  await expect(page.getByRole("link", { name: /Open the full case/ })).toBeVisible();
  await page.keyboard.press("Escape");
  digest = "b";
  await page.evaluate(() => window.dispatchEvent(new Event("test-drop")));
  await expect(task).toContainText("Review evidence changed", { timeout: 12000 });
  const warning = task.getByText("Review evidence changed", { exact: true });
  await expect(warning).toBeInViewport({ ratio: 1 });
  expect(await warning.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  await page.screenshot({ animations: "disabled", path: test.info().outputPath("warning-" + width + ".png") });
  await page.getByText("Change task", { exact: false }).first().click();
  const panel = page.getByRole("region", { name: "Task status" });
  await expect(panel).toContainText("Review evidence changed since you opened this task");
  await expect(panel).toContainText("Waiting on you · Needs approval");
  await expect(page.getByRole("button", { name: /WP-0007 · Phase · In verification/ })).toBeVisible();
  await expect(panel).toContainText("Confirm the pump curve");
  await expect(panel.getByText(/Checked/)).toBeVisible();
  await page.screenshot({ animations: "disabled", path: test.info().outputPath("review-" + width + ".png") });
  await page.evaluate(() => window.dispatchEvent(new Event("test-drop")));
  await expect(panel).toContainText("Status unavailable");
  await expect(panel).not.toContainText("Confirm the pump curve");
  await expect(task).toContainText("Status unavailable");
  await expect(task).not.toContainText("Review evidence changed");
  await expect(panel).not.toContainText("Waiting on you");
  if (width === 320) {
    await expect(page.getByText("Not live", { exact: true })).toBeVisible();
    // Page width alone misses buttons painted over one another.
    const header = page.getByRole("banner");
    const code = await header.getByRole("link", { name: "Code", exact: true }).boundingBox();
    const inbox = await header.getByRole("link", { name: "Inbox", exact: true }).boundingBox();
    expect(code && inbox && (code.x + code.width <= inbox.x || code.y + code.height <= inbox.y)).toBe(true);
    await page.screenshot({ animations: "disabled", path: test.info().outputPath("offline-320.png") });
  }
  expect(writes).toEqual([]);
});

for (const width of [320, 390, 1440]) {
  test("inspect sample evidence from the keyboard without a provider at " + width, async ({ page, context }) => {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 844 });
    const writes = await prepare(page, false);
    await page.route("**/chat/capabilities", route => route.fulfill(json({ enabled: true, model: "", seats: [], challenge: false })));
    await page.route("**/packages", route => route.fulfill(json([])));
    await page.goto("/?launch=1");
    await expect(page.getByText(/No assistant is ready yet/)).toBeVisible();
    const sample = page.getByText("Explore a sample review");
    await expect(sample).toBeInViewport({ ratio: 1 });
    await context.setOffline(true);
    await sample.focus();
    await page.keyboard.press("Enter");
    const review = page.getByRole("region", { name: "Sample review" });
    await expect(review).toContainText("Read only");
    await expect(review.locator("a, button, input, form")).toHaveCount(0);
    await page.keyboard.press("Tab");
    const evidence = review.getByText("Inspect the evidence");
    await expect(evidence).toBeFocused();
    await page.keyboard.press("Space");
    await expect(review.getByText(/current file says/)).toBeInViewport({ ratio: 1 });
    expect(await review.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ animations: "disabled", path: test.info().outputPath("sample-" + width + ".png") });
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await expect(review).toBeHidden();
    expect(writes).toEqual([]);
  });
}
