/**
 * Cross-browser smoke: the shell and its navigation work in Chromium, Firefox and WebKit. Every other
 * spec here skips the last two. Runs against `vite preview` with recorded API answers (mock-api.ts).
 * Run: pnpm exec playwright test e2e/smoke-cross-browser.spec.ts --project=chromium --project=firefox --project=webkit --reporter=list
 */
import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "./mock-api.js";

test.beforeEach(async ({ page }) => {
  await mockApi(page);
  // The live event stream is Server-Sent Events. The shared helper answers it with JSON, which WebKit
  // reports as an uncaught error ("MIME type ... is not text/event-stream"). The real server sends this.
  await page.route("**/events/stream*", (r) => r.fulfill({ status: 200, contentType: "text/event-stream", body: ": open\n\n" }));
});

// The shell keeps its main landmark when a place fails: the error screen renders inside it, and
// React's error boundary raises no pageerror. So check the place's own heading and that the error is absent.
async function expectNoPlaceError(page: Page) {
  await expect(page.getByRole("alert").filter({ hasText: "This place could not be shown" })).toHaveCount(0);
}
async function expectPlaceRendered(page: Page, heading: string) {
  await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  await expectNoPlaceError(page);
}

test("the app shell loads at the default route with no uncaught page error", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.locator("main#main")).toBeVisible();
  await expectPlaceRendered(page, "Board");
  expect(errors).toEqual([]);
});

test("the main landmark renders", async ({ page }) => {
  await page.goto("/inbox");
  await expect(page.getByRole("main")).toBeVisible();
  await expectPlaceRendered(page, "Inbox");
});

test("the skip link is the first focusable element and moves focus to the main region", async ({ page }) => {
  await page.goto("/inbox");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeAttached();
  // First in DOM order among everything focusable. Not asserted with a Tab press: Safari's Tab order
  // depends on a system preference (it skips links unless "Press Tab to highlight each item" is on).
  const firstFocusable = await page.evaluate(() => {
    const sel = 'a[href], area[href], button, input, select, textarea, summary, iframe, [contenteditable], [tabindex]:not([tabindex="-1"])';
    const visible = (e: HTMLElement) => !e.closest("[hidden]") && getComputedStyle(e).visibility !== "hidden" && e.getClientRects().length > 0;
    const el = Array.from(document.querySelectorAll<HTMLElement>(sel)).find((e) => !e.hasAttribute("disabled") && visible(e));
    return el?.textContent?.trim();
  });
  expect(firstFocusable).toBe("Skip to content");
  // Focus plus Enter instead of Tab, for the same reason.
  await skip.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeFocused();
  await expectNoPlaceError(page);
});

test("navigating to another place renders that place's heading", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  // Plant, Inbox and the Agents roster sit under More: open it once (it stays open).
  const more = page.getByRole("navigation", { name: "Places" }).getByRole("button", { name: "More" });
  if ((await more.getAttribute("aria-expanded")) === "false") await more.click();
  for (const label of ["Terminals", "Plant", "Inbox", "Agents roster"]) {
    await page.getByRole("navigation").getByRole("link", { name: label }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: label })).toBeVisible();
  }
  expect(errors).toEqual([]);
});
