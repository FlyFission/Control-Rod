/**
 * The Control room says what is true of the room: one tile per seat (one agent CLI), a count in the
 * top-bar chip, and plain words in the USAGE tile and the Usage limits headline. Mocked API, no daemon.
 * Pictures go to SEAT_SHOTS_DIR (default: test-results/seat-strip-shots, which works on any machine).
 *   THEME_TEST_RELEASE=true pnpm exec playwright test e2e/seat-strip.spec.ts --project=chromium
 */
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { json, mockApi } from "./mock-api.js";

const OUT = process.env["SEAT_SHOTS_DIR"] ?? "test-results/seat-strip-shots";
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

const win = (id: string, used: number, resetsIn: number, minutes?: number, extra: Record<string, unknown> = {}) => ({
  id,
  ...(minutes ? { window_minutes: minutes } : {}),
  used_percent: used,
  resets_at: iso(resetsIn),
  ...extra,
});

/** The room as the owner saw it: Codex and opencode Go out, three seats with plenty left, Claude Code with no reading. */
const mixed = () => [
  { id: "codex", source: "cli-log", observed_at: iso(-11 * HOUR), plan: "plus", windows: [win("seven_day", 100, DAY + 10 * HOUR + 30 * MIN, 10080, { status: "rejected" })] },
  {
    id: "opencode-go",
    source: "codexbar",
    observed_at: iso(-2 * MIN),
    plan: "go",
    windows: [win("five_hour", 0, 4 * HOUR, 300), win("seven_day", 0, 6 * DAY, 10080), win("monthly", 100, 11 * DAY + 7 * HOUR + 30 * MIN)],
  },
  { id: "agy", source: "codexbar", observed_at: iso(-5 * MIN), windows: [win("seven_day", 49, 3 * DAY, 10080)] },
  { id: "grok", source: "codexbar", observed_at: iso(-5 * MIN), windows: [win("monthly", 32, 9 * DAY)] },
  { id: "copilot", source: "codexbar", observed_at: iso(-5 * MIN), windows: [win("monthly", 3, 20 * DAY)] },
  { id: "claude", source: "none", windows: [] },
];
const allAvailable = () => [
  { id: "codex", source: "cli-log", observed_at: iso(-3 * MIN), windows: [win("five_hour", 12, 3 * HOUR, 300), win("seven_day", 31, 5 * DAY, 10080)] },
  { id: "claude", source: "cli-stream", observed_at: iso(-3 * MIN), windows: [win("five_hour", 28, 3 * HOUR, 300), win("seven_day", 44, 4 * DAY, 10080)] },
  ...mixed().slice(2, 5),
];
const allOut = () => mixed().map((p) => (p.windows.length > 0 ? { ...p, observed_at: iso(-MIN), windows: p.windows.map((w) => ({ ...w, used_percent: 100 })) } : p));

async function serve(page: Page, room: { providers: unknown[] }) {
  await mockApi(page);
  const summary = () => ({ read_at: iso(0), scram: { active: false, drill: false }, waiting_on_you: 0, active_runs: 0, held_cards: 0, providers: room.providers });
  await page.route("**/control-room/summary", (r) => r.fulfill(json(summary())));
  await page.route("**/usage/limits", (r) => r.fulfill(json({ reported: true, read_at: iso(0), providers: room.providers, paused_providers: [] })));
  await page.route("**/subscriptions", (r) =>
    r.fulfill(json({ reported: true, probes: [{ id: "claude", display_name: "Claude Code", installed: true, auth: "signed-in", roles: [] }], checkers: [], tiers: [], local_rule: "", pins: [] })),
  );
}

const tile = (page: Page, id: string) => page.locator(`.cr-seat[data-seat="${id}"]`);

test.describe("seat strip", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Pictures are taken on chromium");

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("the mixed room: strip, flashing, acknowledging, chip, headline", async ({ page }) => {
    const room = { providers: mixed() };
    await serve(page, room);
    await page.goto("/control-room");
    const strip = page.getByRole("region", { name: "Seats" });
    await expect(strip).toBeVisible();

    // Above the annunciator bank, and in view without scrolling.
    const stripBox = (await strip.boundingBox())!;
    const bank = (await page.locator(".cr-alarm-bank").boundingBox())!;
    expect(stripBox.y + stripBox.height).toBeLessThanOrEqual(bank.y);
    expect(stripBox.y + stripBox.height).toBeLessThan(900);

    await expect(tile(page, "codex")).toContainText("OUT");
    await expect(tile(page, "codex")).toContainText("7-day window, limit reached");
    await expect(tile(page, "codex")).toContainText("resets in 1d 10h");
    await expect(tile(page, "codex")).toContainText("old reading");
    await expect(tile(page, "opencode-go")).toContainText("monthly, 0% left");
    await expect(tile(page, "claude")).toContainText("NO READING");
    await expect(tile(page, "agy")).toContainText("AVAILABLE");
    const order = await page.locator(".cr-seat").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset["state"]));
    expect(order).toEqual(["out", "out", "no-reading", "ok", "ok", "ok"]);

    // 1. Flashing: one animation of one second on every unacknowledged out tile (1 Hz). Freeze it on the lit frame for the picture.
    const anim = await tile(page, "codex").evaluate((el) => {
      const a = el.getAnimations()[0]!;
      return { name: (a as CSSAnimation).animationName, duration: a.effect?.getTiming().duration };
    });
    expect(anim).toEqual({ name: "cr-seat-flash", duration: 1000 });
    await page.evaluate(() => document.getAnimations().forEach((a) => { a.pause(); a.currentTime = 100; }));
    await page.screenshot({ path: `${OUT}/1-strip-flashing.png` });
    await page.evaluate(() => document.getAnimations().forEach((a) => a.play()));

    // Reduced motion: no animation, a steady outline and the word NEW.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(tile(page, "codex")).toContainText("NEW");
    expect(await tile(page, "codex").evaluate((el) => el.getAnimations().length)).toBe(0);
    await page.screenshot({ path: `${OUT}/1b-strip-reduced-motion.png` });
    await page.emulateMedia({ reducedMotion: "no-preference" });

    // 3. The chip counts seats; it does not show a percentage.
    const toggle = page.getByRole("button", { name: /^Control room/ });
    await expect(toggle).toContainText("2 out");
    await expect(toggle).not.toContainText("%");
    await expect(toggle).toHaveAttribute("aria-label", "Control room: 2 of 6 seats out: Codex and opencode Go; 3 available");
    await page.screenshot({ path: `${OUT}/3-topbar-chip-flashing.png`, clip: { x: 0, y: 0, width: 1440, height: 64 } });

    // 2. Acknowledge: steady from then on, and quiet after a reload.
    await page.getByRole("button", { name: "Acknowledge Codex out" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Acknowledge opencode Go out" }).click();
    await expect(page.getByRole("button", { name: /^Acknowledge/ })).toHaveCount(0);
    await expect(tile(page, "codex")).toContainText("OUT");
    expect(await tile(page, "codex").evaluate((el) => el.getAnimations().length)).toBe(0);
    await page.screenshot({ path: `${OUT}/2-after-acknowledge.png` });
    await page.reload();
    await expect(tile(page, "codex")).toContainText("OUT");
    await expect(page.getByRole("button", { name: /^Acknowledge/ })).toHaveCount(0);
    await page.screenshot({ path: `${OUT}/3-topbar-chip.png`, clip: { x: 0, y: 0, width: 1440, height: 64 } });

    // 4. The Usage limits headline and the USAGE tile say the same thing in words.
    const head = page.locator(".cr-summary");
    await expect(head).toHaveText(
      "2 of 6 seats out: Codex (7-day window, resets in 1d 10h), opencode Go (monthly, resets in 11d 7h). 3 available. Claude Code has no reading yet.",
    );
    await expect(page.locator('.cr-alarm-tile[title^="USAGE"]')).toContainText("2 out · 3 available");
    const vital = page.locator(".cr-vital", { hasText: "Seats" });
    await expect(vital).toContainText("3 of 6 available");
    await expect(vital).toContainText("Next back: Codex in 1d 10h");
    await head.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/4-usage-headline.png` });

    // The strip has no WCAG 2.2 AA violations, contrast included.
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).include(".cr-seat-strip").analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join("; ")}`)).toEqual([]);

    // Clicking a tile takes you to that seat's card.
    await tile(page, "agy").getByRole("button", { name: /Antigravity/ }).click();
    await expect(page.locator("#seat-agy")).toBeFocused();
  });

  test("a narrow window still reads", async ({ page }) => {
    await serve(page, { providers: mixed() });
    await page.setViewportSize({ width: 820, height: 900 });
    await page.goto("/control-room");
    await expect(page.getByRole("region", { name: "Seats" })).toBeVisible();
    await page.screenshot({ path: `${OUT}/7-narrow-820.png` });
  });

  test("every seat available", async ({ page }) => {
    await serve(page, { providers: allAvailable() });
    await page.goto("/control-room");
    await expect(page.locator(".cr-summary")).toHaveText("All 5 seats available.");
    await expect(page.getByRole("button", { name: /^Acknowledge/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Control room/ })).not.toContainText("out");
    await page.screenshot({ path: `${OUT}/5-all-available.png` });
  });

  test("every seat out", async ({ page }) => {
    await serve(page, { providers: allOut() });
    await page.goto("/control-room");
    await expect(page.locator(".cr-summary")).toContainText("Every seat with a reading is out (5 of 6)");
    const toggle = page.getByRole("button", { name: /^Control room/ });
    await expect(toggle).toContainText("5 out");
    await expect(toggle).toHaveClass(/tone-stuck/);
    await page.screenshot({ path: `${OUT}/6-all-out.png` });
  });
});
