/**
 * Projects close out (@functional): every project has the same ⋯ menu (Rename, Project settings,
 * Archive); Archive is undone from the line it leaves, and Archived lists it with Restore.
 */
import { mkdirSync } from "node:fs";
import { expect, test } from "./fixtures.js";

const shots = process.env.SHOTS_DIR;
test.describe("@functional", () => {
  test("rename, archive, undo, archive again and restore a project from the rail", async ({ page }) => {
    test.setTimeout(180000);
    if (shots) mkdirSync(shots, { recursive: true });
    const shot = async (n: string) => { if (shots) await page.screenshot({ path: `${shots}/${n}.png` }); };
    const rail = page.locator(".rail-projects");
    await page.getByRole("button", { name: "New project" }).first().click();
    const dlg = page.locator("dialog[open]");
    await dlg.getByRole("textbox").first().fill("Website refresh");
    await dlg.getByRole("button", { name: /create|new project/i }).last().click();
    await expect(dlg).toBeHidden();

    await rail.getByLabel("Options for Website refresh").click();
    await shot("1-project-menu");
    await rail.getByRole("button", { name: "Rename" }).click();
    await rail.getByLabel("New name for Website refresh").fill("Site v2");
    await page.keyboard.press("Enter");
    await expect(rail.getByRole("button", { name: "Site v2" })).toBeVisible();

    await rail.getByLabel("Options for Site v2").click();
    await rail.getByRole("button", { name: "Archive project" }).click();
    await expect(rail.getByRole("status")).toContainText("Archived Site v2.");
    await expect(rail.getByRole("button", { name: "Site v2" })).toHaveCount(0);
    await shot("2-archived-undo");
    await rail.getByRole("button", { name: "Undo" }).click();
    await expect(rail.getByRole("button", { name: "Site v2" })).toBeVisible();

    await rail.getByLabel("Options for Site v2").click();
    await rail.getByRole("button", { name: "Archive project" }).click();
    await expect(rail.getByRole("button", { name: "Site v2" })).toHaveCount(0);
    await page.reload();
    await rail.getByText("Archived (1)").click();
    await shot("3-archived-list");
    await rail.getByRole("button", { name: "Restore Site v2" }).click();
    await expect(rail.getByRole("button", { name: "Site v2" })).toBeVisible();

    await rail.getByLabel("Options for Site v2").click();
    await rail.getByRole("button", { name: "Project settings" }).click();
    await expect(page.locator("#project-settings")).toHaveAttribute("open", "");
    await shot("4-settings");
    // Closed by hand, then asked for again from the same page: it opens again.
    await page.locator("#project-settings > summary").click();
    await expect(page.locator("#project-settings")).not.toHaveAttribute("open", "");
    await rail.getByLabel("Options for Site v2").click();
    await rail.getByRole("button", { name: "Project settings" }).click();
    await expect(page.locator("#project-settings")).toHaveAttribute("open", "");
  });
});
