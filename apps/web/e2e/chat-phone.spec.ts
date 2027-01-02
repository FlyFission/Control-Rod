/** Chat as a phone app: the whole screen, the on-screen keyboard, the Home Screen install and an unreachable computer. */
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { json, mockApi, noPlaces } from "./mock-api.js";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
// Playwright cannot emulate a phone in Firefox: it refuses isMobile when the page opens.
test.skip(({ browserName }) => browserName === "firefox", "phone emulation needs Chromium or WebKit");

const answer = Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of a long answer about the pump test.`).join("\n\n");
const turn = { turnId: "first", parentTurnId: null, question: "What did the pump test show?", answer, model: "test-model", depth: "quick", seq: 3, citations: [], state: "completed" };

async function openChat(page: Page) {
  await mockApi(page);
  await page.route("**/*", async route => {
    if (route.request().resourceType() !== "document") return route.fallback();
    const response = await route.fetch();
    const body = (await response.text()).replace("<head>", '<head><meta name="controlrod-chat" content="enabled">');
    return route.fulfill({ response, body });
  });
  await page.route("**/chat/**", route => {
    if (route.request().resourceType() === "document") return route.fallback();
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/place")) return route.fulfill(noPlaces);
    if (path === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "test-model", challenge: false }));
    if (path === "/chat/threads/thread") return route.fulfill(json({ id: "thread", turns: [turn], proposals: [] }));
    throw new Error("Unexpected Chat request " + path);
  });
  await page.goto("/chat/thread");
  await expect(page.getByText("Line 30 of a long answer")).toBeVisible();
}
const box = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!;

test("Chat has the whole phone screen, and Code brings the bottom bar back", async ({ page }) => {
  await openChat(page);
  await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Project" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "SCRAM", exact: true })).toBeInViewport();
  const send = await box(page, ".chat-compose");
  expect(send.y + send.height).toBeLessThanOrEqual(844);
  expect((await box(page, ".chat-feed")).height).toBeGreaterThan(480);
  // Only the conversation scrolls.
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([390, 844]);
  await page.screenshot({ path: test.info().outputPath("phone-chat.png") });
  const scan = await new AxeBuilder({ page }).analyze();
  expect(scan.violations.filter(v => v.impact === "critical" || v.impact === "serious")).toEqual([]);

  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("First line");
  await input.press("Enter");
  await expect(input).toHaveValue("First line\n");

  await page.getByRole("link", { name: "Code", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
});

test("the composer stays above the on-screen keyboard", async ({ page }) => {
  // iOS shrinks only the visual viewport when the keyboard opens, and may scroll it.
  await page.addInitScript(() => {
    const view = Object.assign(new EventTarget(), { height: 844, width: 390, offsetTop: 0, offsetLeft: 0, scale: 1 });
    Object.defineProperty(window, "visualViewport", { value: view, configurable: true });
  });
  await openChat(page);
  const resize = (change: object) => page.evaluate(c => {
    Object.assign(window.visualViewport!, c);
    window.visualViewport!.dispatchEvent(new Event("resize"));
  }, change);
  await resize({ height: 480, offsetTop: 60 });
  await expect(page.locator(".shell")).toHaveAttribute("data-keyboard", "");
  const top = await box(page, ".topbar");
  const compose = await box(page, ".chat-compose");
  expect(top.y).toBe(60);
  expect(compose.y + compose.height).toBeLessThanOrEqual(540);
  await expect(page.getByText("Line 30 of a long answer")).toBeInViewport();
  await page.screenshot({ path: test.info().outputPath("phone-keyboard.png") });
  await resize({ height: 844, offsetTop: 0 });
  await expect(page.locator(".shell")).not.toHaveAttribute("data-keyboard", "");
  expect((await box(page, ".shell")).height).toBe(844);
});

test("installs to the Home Screen from its own files", async ({ page, request }) => {
  await openChat(page);
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  const manifest = await (await request.get(href!)).json();
  expect(manifest).toMatchObject({ display: "standalone", start_url: "/", scope: "/" });
  const touch = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  for (const src of [touch!, ...manifest.icons.map((i: { src: string }) => i.src)]) {
    expect((await request.get(src)).headers()["content-type"], src).toContain("image/png");
  }
});

test("the installed app says what to check when the computer cannot be reached", async ({ page, context }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  await mockApi(page);
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  // Mocked routes answer before the network does, so drop them to see the real thing.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.goto("/");
  await context.setOffline(true);
  await page.goto("/chat").catch(() => undefined);
  await expect(page.getByRole("heading", { name: "Your Control Rod computer can't be reached" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Try again" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("phone-offline.png") });
  expect(await page.evaluate(async () => {
    const names = await caches.keys();
    return (await Promise.all(names.map(async n => (await (await caches.open(n)).keys()).map(r => new URL(r.url).pathname)))).flat();
  })).toEqual(["/offline.html"]);
});

test("a browser tab installs no worker", async ({ page }) => {
  await openChat(page);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
});
