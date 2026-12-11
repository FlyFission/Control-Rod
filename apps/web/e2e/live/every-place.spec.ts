/**
 * Every place opens (@functional): on a fresh machine, each place in the rail loads, shows its own
 * heading, and leaves no uncaught error, console error or failed request behind. A release can't
 * ship a place that fails to load (the owner found Plant, Control room and Today broken on Ubuntu).
 */
import { ERROR_PANEL, PLACES } from "../../../desktop/verify-places.mjs";
import { expect, test } from "./fixtures.js";

test.describe("@functional", () => {
  for (const path of PLACES as string[]) {
    test(`${path} opens on a fresh machine`, async ({ page, journal, stack }) => {
      await page.goto(stack.url + path);
      await page.waitForLoadState("networkidle");
      await expect(page.locator(".main, main").first()).toBeVisible();
      await expect(page.getByText(ERROR_PANEL)).toHaveCount(0);
      await journal.step(`place ${path}`, { axe: false });
      expect(journal.pageErrors, `uncaught errors on ${path}`).toEqual([]);
      expect(journal.consoleErrors, `console errors on ${path}`).toEqual([]);
      expect(journal.badResponses, `failed requests on ${path}`).toEqual([]);
    });
  }
});
