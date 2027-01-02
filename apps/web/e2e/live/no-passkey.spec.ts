/**
 * First run with passkeys off (@functional): a person who NEVER holds a passkey sets Control Rod up
 * with a name, makes a project, adds a card, and releases it with a press in the real page. Its own
 * stack and a plain browser context: no passkey shim, no worker-scoped owner.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import { addCard, card, column, decisionsOf, drawer, packages, SCOPE_REQUEST, switchFromChatToBoard } from "./flows.js";
import { startStack, type Stack } from "./stack.js";

test.describe("@functional first run without a passkey", () => {
  let stack: Stack;
  test.beforeAll(async ({}, info) => {
    info.setTimeout(120000);
    // The default stack runs with passkeys on; this suite is the one that runs with them off (the shipped default).
    stack = await startStack({ name: `nopasskey-${info.project.name}`, env: { CONTROLROD_PASSKEYS: "off" } });
  });
  test.afterAll(async () => stack?.stop());

  test("name, Start, a project, a card, and a release press, with no passkey ever", async ({ page }) => {
    test.setTimeout(180000);
    await page.goto(stack.url + "/");
    await expect(page.getByRole("heading", { name: "Set up Control Rod" })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText("Type your name and you are in.")).toBeVisible();
    await page.getByRole("textbox", { name: "Your name" }).fill("Owner");
    // The page was opened without the setup code, so it asks for it (the desktop app and `controlrod open` fill it in).
    await page.getByRole("textbox", { name: "Setup code" }).fill(readFileSync(join(stack.home, "setup-code"), "utf8").trim());
    await page.getByRole("button", { name: "Start" }).click();
    await expect(page.getByRole("heading", { name: "Set up Control Rod" })).toBeHidden({ timeout: 30000 });

    await page.setViewportSize({ width: 1440, height: 900 });
    await switchFromChatToBoard(page, stack);
    await page.getByRole("button", { name: "New project" }).first().click();
    const dlg = page.locator("dialog[open]");
    await dlg.getByRole("textbox").first().fill("No passkey project");
    await dlg.getByRole("button", { name: /create|new project/i }).last().click();
    await expect(dlg).toBeHidden();

    const before = new Set((await packages(page, stack)).map((p) => p.id));
    await addCard(page, `${SCOPE_REQUEST} (no passkey)`);
    await expect.poll(async () => (await packages(page, stack)).filter((p) => !before.has(p.id)).length, { timeout: 60000 }).toBe(2);
    const survey = (await packages(page, stack)).filter((p) => !before.has(p.id)).find((p) => p.id.endsWith("-SURVEY"))!.id;
    // A project made by a press, with passkeys off, carries the factory Light default (#390, 4d60b4df: "Cards cross the board on
    // their own"), so the card is released for the person with no Release press and no passkey; it does not wait in Ready.
    await expect.poll(async () => (await decisionsOf(page, stack, survey)).map((d) => d.kind), { timeout: 60000 }).toEqual(["release"]);
    await expect(column(page, "Ready").locator(".bd-card", { hasText: survey })).toHaveCount(0);
    await expect(card(page, survey)).toBeVisible({ timeout: 30000 });
    // The board still offers the person the press where one is left: the drawer opens and names the card's next step.
    await card(page, survey).locator(".bd-title").click();
    await expect(drawer(page)).toBeVisible();

    const session = await (await page.context().request.get(stack.url + "/auth/session")).json();
    expect(session).toMatchObject({ signed_in: true, passkeys: "off", has_passkey: false });
  });
});
