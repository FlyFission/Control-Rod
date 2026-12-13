/**
 * Fixing a typo on a card (@functional): the person types a request with a typo, opens the card, changes
 * its title in the real drawer and sees the new words on the board; then, after an agent has the work,
 * uses "Edit and run again", which sends the card back with the corrected words and starts it again.
 * Its own stack, passkeys off. Set CARD_EDIT_SHOTS=<folder> to save screenshots.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { addCard, card, column, decisionsOf, drawer, packages, SCOPE_REQUEST } from "./flows.js";
import { startStack, type Stack } from "./stack.js";

const SHOTS = process.env["CARD_EDIT_SHOTS"];
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

test.describe("@functional fixing the words on a card", () => {
  let stack: Stack;
  test.beforeAll(async ({}, info) => {
    info.setTimeout(120000);
    // The default stack runs with passkeys on (e2e/live/stack.ts); this suite is the one with them off, the shipped default.
    stack = await startStack({ name: `cardedit-${info.project.name}`, env: { CONTROLROD_PASSKEYS: "off" } });
  });
  test.afterAll(async () => stack?.stop());

  test("edit a draft's title in place, then edit and run it again", async ({ page }) => {
    test.setTimeout(240000);
    await page.goto(stack.url + "/");
    await expect(page.getByRole("heading", { name: "Set up Control Rod" })).toBeVisible({ timeout: 30000 });
    await page.getByRole("textbox", { name: "Your name" }).fill("Owner");
    await page.getByRole("textbox", { name: "Setup code" }).fill(readFileSync(join(stack.home, "setup-code"), "utf8").trim());
    await page.getByRole("button", { name: "Start" }).click();
    await expect(page.getByRole("heading", { name: "Set up Control Rod" })).toBeHidden({ timeout: 30000 });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "New project" }).first().click();
    const dlg = page.locator("dialog[open]");
    await dlg.getByRole("textbox").first().fill("Card edit project");
    await dlg.getByRole("button", { name: /create|new project/i }).last().click();
    await expect(dlg).toBeHidden();

    // A project made by a press, with passkeys off, follows the factory Light default (#390, 4d60b4df), so cards cross Ready on their
    // own. This test is about a draft that waits to be edited and released, so the person turns "Three-way" on above Ready first.
    const stopForMe = column(page, "Ready").getByRole("checkbox", { name: "Three-way" });
    await stopForMe.click();
    await expect(stopForMe).toBeChecked();
    await expect(stopForMe).toBeEnabled();

    const before = new Set((await packages(page, stack)).map((p) => p.id));
    await addCard(page, `${SCOPE_REQUEST} (card edit)`);
    await expect.poll(async () => (await packages(page, stack)).filter((p) => !before.has(p.id)).length, { timeout: 60000 }).toBe(2);
    const fresh = (await packages(page, stack)).filter((p) => !before.has(p.id));
    const survey = fresh.find((p) => p.id.endsWith("-SURVEY"))!;
    const sow = fresh.find((p) => p.id.endsWith("-SOW"))!;
    await expect(column(page, "Ready").locator(".bd-card", { hasText: survey.id })).toBeVisible({ timeout: 30000 });

    // A: a draft edits in place.
    await card(page, survey.id).locator(".bd-title").click();
    const d = drawer(page);
    await expect(d.getByRole("heading", { level: 2, name: survey.title })).toBeVisible();
    await shot(page, "1-edit-control-at-rest");
    await d.getByRole("button", { name: "Edit", exact: true }).click();
    const title = d.getByRole("textbox", { name: "Title" });
    await expect(title).toHaveValue(survey.title);
    const fixed = "Field survey summary, pump P-101 (typo fixed)";
    await title.fill(fixed);
    await shot(page, "2-editing");
    await title.press("Enter");
    await expect(d.getByRole("textbox", { name: "Title" })).toBeHidden();
    await expect(d.getByRole("heading", { level: 2, name: fixed })).toBeVisible();
    await shot(page, "3-after-save");
    await expect(card(page, survey.id).locator(".bd-title")).toHaveText(fixed);
    const saved = (await packages(page, stack)).find((p) => p.id === survey.id)!;
    expect(saved.title).toBe(fixed);
    expect(saved.status).toBe("draft");
    expect(saved.revision).toBe(0);

    // Escape cancels and keeps the words.
    await d.getByRole("button", { name: "Edit", exact: true }).click();
    await d.getByRole("textbox", { name: "Title" }).fill("Something else");
    await page.keyboard.press("Escape");
    await expect(d.getByRole("heading", { level: 2, name: fixed })).toBeVisible();

    // The closed-card state explains itself: reject the other card and read why it cannot change.
    await page.keyboard.press("Escape");
    await expect(drawer(page)).toBeHidden();
    await card(page, sow.id).locator(".bd-title").click();
    await drawer(page).getByRole("button", { name: "Other choices" }).click();
    await drawer(page).getByRole("button", { name: "Close card" }).click();
    await drawer(page).getByRole("button", { name: "Close card" }).last().click().catch(() => undefined);
    await expect.poll(async () => (await packages(page, stack)).find((p) => p.id === sow.id)?.status, { timeout: 20000 }).toBe("closed");
    await expect(drawer(page).getByRole("button", { name: "Edit, not available" })).toBeVisible({ timeout: 20000 });
    await expect(drawer(page).getByText(/This card is closed/).first()).toBeVisible();
    await shot(page, "4-refused-and-explained");
    await page.keyboard.press("Escape");

    // B: release it so an agent has the work, then edit and run again.
    await card(page, survey.id).locator(".bd-title").click();
    await drawer(page).getByRole("button", { name: "Yes, start it", exact: true }).click();
    await expect.poll(async () => (await decisionsOf(page, stack, survey.id)).map((x) => x.kind), { timeout: 30000 }).toEqual(["release"]);
    await expect(drawer(page).getByRole("button", { name: "Edit and run again" })).toBeVisible({ timeout: 30000 });
    await shot(page, "5-edit-and-run-again-offered");
    await drawer(page).getByRole("button", { name: "Edit and run again" }).click();
    await expect(drawer(page).getByText(/kept as recorded/)).toBeVisible();
    const second = "Field survey summary, pump P-101 (run again with new words)";
    await drawer(page).getByRole("textbox", { name: "Title" }).fill(second);
    await shot(page, "6-edit-and-run-again-editing");
    await drawer(page).getByRole("button", { name: "Save and run again" }).click();
    await expect(drawer(page).getByRole("heading", { level: 2, name: second })).toBeVisible({ timeout: 30000 });
    await expect.poll(async () => (await decisionsOf(page, stack, survey.id)).map((x) => x.kind), { timeout: 30000 }).toEqual(["release", "return", "release"]);
    const after = (await packages(page, stack)).find((p) => p.id === survey.id)!;
    expect(after.title).toBe(second);
    expect(after.revision).toBe(1);
    await shot(page, "7-after-run-again");
  });
});
