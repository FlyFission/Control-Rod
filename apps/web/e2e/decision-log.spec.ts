import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { CARDS, cardView, CHAIN, INBOX } from "../src/test/decisionRecords.js";
import { json, mockApi } from "./mock-api.js";

/** Decisions in a real browser, over made-up records. DECISION_SHOTS=<dir> also saves pictures. */
const SHOTS = process.env.DECISION_SHOTS;

test.use({ actionTimeout: 10_000 });

async function open(page: Page) {
  await mockApi(page);
  await page.route(/\/events\?/, (r) => {
    const q = new URL(r.request().url()).searchParams;
    return r.fulfill(json(q.has("after") ? [] : [...CHAIN].reverse()));
  });
  await page.route(/\/inbox(\?|$)/, (r) => (r.request().headers()["accept"]?.includes("text/html") ? r.fallback() : r.fulfill(json(INBOX))));
  await page.route(/\/packages$/, (r) => (r.request().headers()["accept"]?.includes("text/html") ? r.fallback() : r.fulfill(json(CARDS))));
  await page.route(/\/packages\/WP-01\d\d$/, (r) => (r.request().headers()["accept"]?.includes("text/html") ? r.fallback() : r.fulfill(json(cardView(r.request().url().split("/").at(-1)!)))));
  await page.goto("/decisions");
  await expect(page.getByRole("heading", { name: "Waiting on you (2)" })).toBeVisible();
}

for (const [name, size] of [["desktop", { width: 1440, height: 1100 }], ["phone", { width: 390, height: 844 }]] as const)
  test(`reads, opens and searches at ${name} width without sideways scroll`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page);
    const first = page.getByRole("article", { name: "Accept this work?" });
    await expect(first.locator(".dl-text")).toHaveText(["The check passed with a finding, so a person decides."]);
    await expect(first.getByRole("link", { name: "Open and decide" })).toBeInViewport();
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && [...document.querySelectorAll(".dl *")].every((el) => el.getBoundingClientRect().right <= window.innerWidth + 1));
    expect(await fits()).toBe(true);
    const checkAccessibility = async () => {
      const result = await new AxeBuilder({ page }).include(".dl").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
    };
    await checkAccessibility();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/decisions-${name}-top.png` });

    await page.getByRole("searchbox", { name: "Search decisions" }).fill("steam");
    const row = page.getByRole("button", { name: /Two routes fit/ });
    await row.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Chosen by ben")).toBeVisible();
    expect(await fits()).toBe(true);
    await page.getByRole("searchbox", { name: "Search decisions" }).fill("");
    await page.getByRole("button", { name: "Accepted version 1" }).last().click();
    await expect(page.getByText("Signed with a passkey.")).toBeVisible();
    expect(await fits()).toBe(true);
    await checkAccessibility();
    if (SHOTS) {
      await row.evaluate((el) => el.closest(".dl-day")!.scrollIntoView());
      await page.screenshot({ path: `${SHOTS}/decisions-${name}-opened.png` });
    }
  });

test("a set aside decision leads to the one that replaced it", async ({ page }) => {
  await open(page);
  await page.getByRole("combobox", { name: "Show" }).selectOption("set-aside");
  await page.getByRole("button", { name: /Released version 1/ }).click();
  await page.locator(".dl-ref").click();
  const target = page.locator("button.dl-open", { hasText: "Sent back version 1" });
  await expect(target).toBeFocused();
  await expect(target).toHaveAttribute("aria-expanded", "true");
});
