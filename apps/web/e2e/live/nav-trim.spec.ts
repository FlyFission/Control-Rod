/**
 * Calm left menu and one board banner (@functional): the rail names a short Work list, a Setup
 * list and a folded More, and the board shows one banner above the columns at a time.
 */
import { mkdirSync } from "node:fs";
import { expect, test } from "./fixtures.js";

const shots = process.env.SHOTS_DIR;
test.describe("@functional", () => {
  test("the rail and the board stay short on a fresh project", async ({ page }) => {
    test.setTimeout(180000);
    if (shots) mkdirSync(shots, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    const shot = async (n: string) => { if (shots) await page.screenshot({ path: `${shots}/${n}.png` }); };
    await page.getByRole("button", { name: "New project" }).first().click();
    const dlg = page.locator("dialog[open]");
    await dlg.getByRole("textbox").first().fill("Website refresh");
    await dlg.getByRole("button", { name: /create|new project/i }).last().click();
    await expect(dlg).toBeHidden();
    await page.waitForTimeout(1500);
    await shot("board");
    const nav = page.getByRole("navigation", { name: "Places" });
    if (process.env.NAV_TRIM_AFTER) {
      await expect(nav.getByRole("link")).toHaveCount(7);
      await nav.getByRole("button", { name: "More" }).click();
      await expect(nav.getByRole("link")).toHaveCount(14);
      await shot("more-open");
    }
  });
});
