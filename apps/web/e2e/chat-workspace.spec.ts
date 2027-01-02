import { expect, test, type Page } from "@playwright/test";
import { connectedStream, json, mockApi } from "./mock-api.js";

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
    await expect(task.getByText("Pre-check passed. Inspect the evidence before deciding.")).toBeInViewport({ ratio: 1 });
    await expect(task.getByText(/Review work/)).toBeInViewport({ ratio: 1 });
    await expect(home.getByRole("button", { name: /Continue chat · WP-0007/ })).toBeInViewport({ ratio: 1 });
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
  });
}
