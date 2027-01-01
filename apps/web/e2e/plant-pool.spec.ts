/**
 * The Plant as a 3D pool, drawn for real by the browser's software renderer: it starts, draws more
 * than an empty canvas, opens a waiting card in the side panel, and gives the graphics back when left.
 * Run: pnpm exec playwright test e2e/plant-pool.spec.ts --project=chromium --trace off
 */
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api.js";

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] }, viewport: { width: 1280, height: 720 } });

test("the pool draws, opens a waiting card, and hands over to the list", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem("cr.plant.drawing", "3d"));
  await mockApi(page);
  await page.goto("/plant");
  await expect(page.getByRole("heading", { name: /running\. .* on you\./ })).toBeVisible();
  await expect(page.getByText("Filling the pool")).toHaveCount(0, { timeout: 30_000 });
  const pool = page.getByRole("application");
  // A drawn pool is a detailed picture; a blank canvas of this size compresses to almost nothing.
  await expect.poll(async () => (await pool.screenshot()).length, { timeout: 30_000 }).toBeGreaterThan(150_000);

  const found = await new AxeBuilder({ page }).include(".core-view").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(found.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);

  await page.getByRole("button", { name: "Take the next one" }).click();
  await expect(page.locator(".bd-drawer")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".bd-drawer")).toHaveCount(0);

  const gl = await pool.evaluateHandle((c: HTMLCanvasElement) => c.getContext("webgl2")!);
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(pool).toHaveCount(0);
  await expect.poll(() => gl.evaluate((context) => context.isContextLost())).toBe(true);
  await gl.dispose();
  await page.getByRole("radio", { name: "Plant" }).click();
  await expect(pool).toBeVisible();
  await expect(page.getByText("Filling the pool")).toHaveCount(0, { timeout: 30_000 });
  await pool.evaluate((c: HTMLCanvasElement) => c.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext());
  await expect(page.getByText(/3D pool is unavailable/)).toBeVisible();
  await expect(page.locator(".plant-scene")).toBeVisible();
  expect(errors).toEqual([]);
});

test.describe("narrow pool", () => {
  test.use({ viewport: { width: 320, height: 640 }, reducedMotion: "reduce", hasTouch: true });

  test("keeps the rail below the heading, holds the water still and returns focus after a tap", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium");
    await page.addInitScript(() => localStorage.setItem("cr.plant.drawing", "3d"));
    await mockApi(page);
    await page.goto("/plant");
    const pool = page.getByRole("application");
    await expect(pool).toBeVisible();
    await expect(page.getByText("Filling the pool")).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: /running/ })).toBeVisible();
    const box = (await pool.boundingBox())!;
    const title = (await page.locator(".core-head h2").boundingBox())!;
    expect.soft(box.y).toBeGreaterThanOrEqual(title.y + title.height);
    expect(await pool.evaluate((c: HTMLCanvasElement) => Boolean(c.getContext("webgl2")))).toBe(true);
    // Sample inside the pool, away from clocks. Allow several reduced-motion frames between samples.
    const clip = { x: box.x + 20, y: box.y + box.height / 2, width: 280, height: 60 };
    await page.waitForTimeout(1500);
    const first = await page.screenshot({ clip });
    await page.waitForTimeout(1200);
    expect.soft((await page.screenshot({ clip })).equals(first)).toBe(true);
    const next = page.getByRole("button", { name: "Take the next one" });
    await next.tap();
    await expect(page.locator(".bd-drawer")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(next).toBeFocused();
  });
});

test("keeps keyboard selection visible beyond the rack and leaves browser zoom alone", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page);
  await page.addInitScript(() => localStorage.setItem("cr.plant.drawing", "3d"));
  await page.route((u) => u.pathname === "/packages", (route) => route.fulfill({
    json: Array.from({ length: 12 }, (_, i) => ({ id: "draft-" + i, title: "Draft " + i + (i === 11 ? " detailed review".repeat(20) : ""), project: "plant-a", status: "draft" })),
  }));
  await page.goto("/plant");
  const pool = page.getByRole("application");
  await expect(pool).toBeVisible();
  await expect(page.getByText("Filling the pool")).toHaveCount(0, { timeout: 30_000 });
  await pool.focus();
  await page.keyboard.press("ArrowLeft");
  const tip = page.locator(".core-tip");
  await expect(tip).toContainText("Draft 11");
  const status = tip.getByText("Up next", { exact: true });
  await expect(status).toBeInViewport({ ratio: 1 });
  expect(await tip.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(tip).toBeInViewport({ ratio: 1 });
  await expect(tip).toHaveCSS("outline-style", "solid");
  await expect(pool).toBeFocused();
  const canceled = await pool.evaluate((el) => {
    const wheel = (options: WheelEventInit) => !el.dispatchEvent(new WheelEvent("wheel", { ...options, cancelable: true, deltaY: 20 }));
    const keyboard = (key: string) => !el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    return [wheel({}), wheel({ ctrlKey: true }), wheel({ metaKey: true }), keyboard("+"), keyboard("-"), keyboard("0")];
  });
  expect(canceled).toEqual([true, false, false, true, true, true]);
  await page.keyboard.press("Escape");
  await expect(page.locator(".sr-only[role=status]").filter({ hasText: "Draft 11" })).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Take the next one" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "List", exact: true })).toBeFocused();
});

test("allows scrolling past the canvas to the trace on a short phone", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 460 });
  await mockApi(page);
  await page.addInitScript(() => localStorage.setItem("cr.plant.drawing", "3d"));
  await page.goto("/plant");
  const pool = page.getByRole("application");
  await expect(pool).toBeVisible();
  await expect(page.getByRole("slider")).toBeAttached();
  const view = page.locator(".core-view");
  expect(await view.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await pool.hover();
  await page.mouse.wheel(0, 480);
  await expect.poll(() => view.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(page.getByRole("slider")).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Replay the shift" })).toBeInViewport({ ratio: 1 });
});

test("keeps project labels and rack counts between the scene and trace on a laptop", async ({ page }) => {
  await mockApi(page);
  await page.addInitScript(() => localStorage.setItem("cr.plant.drawing", "3d"));
  const at = new Date(Date.now() - 3600_000).toISOString();
  await page.route((u) => u.pathname === "/packages", (route) => route.fulfill({
    json: Array.from({ length: 4 }, (_, n) => ({
      id: "WP-" + String(7 + n).padStart(4, "0"), project: "unit-" + n,
      title: "Unit " + n, status: n < 2 ? "in-work" : "draft",
    })),
  }));
  await page.route((u) => u.pathname === "/events", (route) => route.fulfill({
    json: [{ seq: 1, type: "run.started", data: { package: "WP-0008", role: "author" }, at }],
  }));
  await page.goto("/plant");
  const pool = page.getByRole("application");
  await expect(pool).toBeVisible();
  await expect(page.getByText("Filling the pool")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator(".core-project")).toHaveCount(4);
  const scene = (await pool.boundingBox())!;
  const trace = (await page.locator(".core-strip").boundingBox())!;
  const header = (await page.locator(".core-head").boundingBox())!;
  expect(scene.y).toBeGreaterThanOrEqual(header.y + header.height);
  for (const label of await page.locator(".core-tag").all()) {
    const box = (await label.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(scene.y + scene.height);
    expect(box.y + box.height).toBeLessThanOrEqual(trace.y);
  }
  const slider = page.getByRole("slider");
  const end = Number(await slider.getAttribute("max"));
  for (const [key, offset] of [["ArrowLeft", 1], ["ArrowLeft", 2], ["ArrowRight", 1], ["End", 0]] as const) {
    await slider.press(key);
    await expect(slider).toHaveValue(String(end - offset * 60_000));
  }
  await expect(slider).toHaveAttribute("aria-valuetext", "Now");
  await page.setViewportSize({ width: 1200, height: 720 });
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(page.getByRole("radio", { name: "List" })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".plant-scene")).toHaveCount(0);
});

test("keeps the pool reachable below stacked real and drill warnings on a short phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockApi(page);
  await page.addInitScript(() => localStorage.setItem("cr.plant.drawing", "3d"));
  const at = new Date().toISOString();
  await page.route((url) => url.pathname === "/scrams", (route) => route.fulfill({
    json: { scrams: ["real", "drill"].map((id) => ({
      scram: { id, scope: "organization", drill: id === "drill", reason: "Example hold", pulled_by: "operator", at },
      run_count: 1, stopped: { at, runs: 1, ms_to_stop: 1 },
    })) },
  }));
  await page.goto("/plant");
  const root = page.locator(".core-view");
  await expect(page.locator(".scram-banner-item")).toHaveCount(2);
  await expect(root).toBeVisible();
  const pool = root.getByRole("application");
  await pool.scrollIntoViewIfNeeded();
  await expect(pool).toBeInViewport({ ratio: 0.5 });
  const slider = root.getByRole("slider");
  await root.locator(".core-strip").scrollIntoViewIfNeeded();
  await expect(slider).toBeInViewport({ ratio: 1 });
  await expect(slider).toBeDisabled();
});

for (const [width, height] of [[1440, 900], [1280, 800], [390, 844], [320, 568]] as const) {
  test(`intake stays below the Plant header at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mockApi(page);
    await page.addInitScript(() => localStorage.setItem("cr.plant.drawing", "3d"));
    const since = new Date(Date.now() - 3600_000).toISOString();
    const title = "Review the pump request" + (width === 320 ? " input".repeat(30) : "");
    const href = { to: "/packages" };
    const item = { kind: "permission", capture_id: "CAP", title, since, detail: "Review the request", risk: { rank: 1, label: "Gate" }, href };
    const figure = {
      id: "intake", role: "intake", package_id: "CAP", package_revision: 0, title, state: "needs", place: "your-office",
      cause: item.detail, run_status: "queued", marks: { gate: false, safety: false }, data_lane: "internal", since, href,
    };
    const cards = Array.from({ length: 20 }, (_, i) => ({ id: "draft-" + i, title: "Draft " + i, project: "alpha", status: "draft" }));
    await page.route((u) => u.pathname === "/packages", (r) => r.request().isNavigationRequest() ? r.fallback() : r.fulfill({ json: cards }));
    let release!: () => void;
    const capturesReady = new Promise<void>((resolve) => { release = resolve; });
    await page.route((u) => u.pathname === "/captures", async (r) => {
      await capturesReady;
      await r.fulfill({ json: [{
        schema_version: "0.1.0", source: "web", id: "CAP", lane: "internal", text: title, created_at: since,
        disposition: "pending", intake: { run_id: "intake", status: "queued" },
      }] });
    });
    await page.route((u) => u.pathname === "/inbox", (r) => r.fulfill({ json: { items: [item], waiting_on_others: [], digest: { head: 1, lines: [] } } }));
    await page.route((u) => u.pathname === "/office/figures", (r) => r.fulfill({
      json: { figures: [figure], needs_me: 1, inbox_items: 1, hidden: 0, generated_at: new Date().toISOString() },
    }));
    await page.goto("/plant");
    const pool = page.getByRole("application");
    await expect(page.getByText("Filling the pool")).toHaveCount(0, { timeout: 30_000 });
    const action = page.getByRole("link", { name: "Open the Inbox" });
    await expect(action).toBeVisible();
    await pool.press("ArrowRight");
    await page.keyboard.press("Enter");
    const panel = page.getByRole("complementary", { name: title });
    const close = panel.getByRole("button", { name: "Close" });
    await expect(close).toBeFocused();
    const head = (await page.locator(".core-head").boundingBox())!;
    const box = (await panel.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(head.y + head.height);
    await expect(action).toBeVisible();
    expect(box.y + box.height).toBeLessThanOrEqual((await page.locator(".core-strip").boundingBox())!.y);
    await expect(close).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Tab");
    const browse = panel.getByRole("link", { name: "Browse recent requests" });
    await expect(browse).toBeFocused();
    await expect(browse).toBeInViewport({ ratio: 1 });
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(pool).toBeFocused();
    await expect(panel).toHaveCount(0);
    await pool.press("ArrowRight");
    await page.keyboard.press("Enter");
    await browse.press("Enter");
    await expect(page).toHaveURL(/packages#captures-title$/);
    const section = page.locator(".captures-panel");
    const summary = section.locator("summary");
    await expect(page.getByText("20 cards", { exact: true })).toBeVisible();
    release();
    await expect(section.locator(".capture-row")).toHaveCount(1);
    await expect(section).toHaveJSProperty("open", true);
    await expect(summary).toBeFocused();
    await expect(summary).toBeInViewport({ ratio: 1 });
    await expect(section.locator(".capture-row")).toBeInViewport();
    await page.keyboard.press("Enter");
    await expect(section).toHaveJSProperty("open", false);
    await page.keyboard.press("Space");
    await expect(section).toHaveJSProperty("open", true);
  });
}

test("late agent marks repaint a settled reduced motion pool", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("cr.plant.drawing", "3d"));
  await mockApi(page);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/agent-marks/*.svg", async (route) => {
    await pending;
    await route.continue();
  });
  await page.goto("/plant", { waitUntil: "domcontentloaded" });
  const pool = page.getByRole("application");
  await expect(pool).toBeVisible();
  await expect(page.getByText("Filling the pool")).toHaveCount(0, { timeout: 30_000 });
  // Decode actual canvas screenshots. WebGL can discard the drawing buffer after presenting it.
  const snapshot = async () => (await pool.screenshot()).toString("base64");
  const before = await snapshot();
  const changed = async () => page.evaluate(async ([first, second]) => {
    const pixels = async (png: string) => {
      const image = new Image();
      image.src = "data:image/png;base64," + png;
      await image.decode();
      const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      return new Uint32Array(ctx.getImageData(0, 0, image.width, image.height).data.buffer);
    };
    const a = await pixels(first);
    const b = await pixels(second);
    return b.filter((pixel, i) => pixel !== a[i]).length;
  }, [before, await snapshot()] as const);
  expect(await changed()).toBe(0);
  release();
  await expect.poll(changed, { timeout: 4000 }).toBeGreaterThan(0);
});
