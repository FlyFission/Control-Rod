/**
 * Close-out pass (@functional): everything a person opens can be closed the same way, and a card can
 * be closed and found again (owner, 2026-12-05: "I can't close things out"). SHOTS_DIR keeps pictures.
 */
import { mkdirSync } from "node:fs";
import { expect, test } from "./fixtures.js";
import { draftPair, drawer } from "./flows.js";

const shots = process.env.SHOTS_DIR;
test.describe("@functional", () => {
  test("drop-downs close on a blank click and Esc; a closed card leaves the board and stays findable", async ({ page, stack }) => {
    test.setTimeout(240000);
    if (shots) mkdirSync(shots, { recursive: true });
    const shot = async (n: string) => { if (shots) await page.screenshot({ path: `${shots}/${n}.png` }); };
    await page.getByRole("button", { name: "New project" }).first().click();
    const dlg = page.locator("dialog[open]");
    await dlg.getByRole("textbox").first().fill("Website refresh");
    await dlg.getByRole("button", { name: /create|new project/i }).last().click();
    await expect(dlg).toBeHidden();
    const { survey } = await draftPair(page, stack, "close-out");

    // The column's own name stays readable beside its agent picker.
    const working = page.getByRole("region", { name: "Agent working", exact: true });
    const heading = working.getByRole("heading").first();
    expect((await heading.boundingBox())!.height).toBeLessThan(40);
    await shot("1-board");

    // Runs: a click on blank page closes it (it used to wait for focus to move).
    const runs = page.locator("details.active-runs").first();
    await runs.locator("summary").click();
    await expect(runs).toHaveAttribute("open", "");
    await page.mouse.click(700, 960);
    await expect(runs).not.toHaveAttribute("open", "");
    // View options: Esc closes it.
    const view = page.locator("details.bd-view-settings");
    await view.locator("summary").click();
    await expect(view).toHaveAttribute("open", "");
    await page.keyboard.press("Escape");
    await expect(view).not.toHaveAttribute("open", "");

    // Close a card: Other choices > Close card, sign, and it moves under Closed cards.
    await page.locator(".bd-card").filter({ hasText: survey }).first().locator(".bd-title").click();
    const d = drawer(page);
    await d.getByRole("button", { name: "Other choices" }).click();
    await d.getByRole("button", { name: "Close card" }).click();
    await shot("2-close-card");
    await d.getByRole("button", { name: /^(Sign: )?Close card$/ }).last().click();
    await expect(page.locator(".bd-card").filter({ hasText: survey })).toHaveCount(0, { timeout: 30000 });
    await page.keyboard.press("Escape");
    const closed = page.locator("details.bd-closed");
    await closed.locator("summary").click();
    await expect(closed.getByText(survey)).toBeVisible();
    await closed.scrollIntoViewIfNeeded();
    await shot("3-closed-cards");

    // Packages shows the project's name and the request as typed, not the app's own tags.
    await page.goto(stack.url + "/packages");
    await expect(page.getByText("[project-id:")).toHaveCount(0);
    await expect(page.getByText(/prj_/)).toHaveCount(0);
    await shot("4-packages");
  });
});
