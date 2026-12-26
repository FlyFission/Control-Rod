/**
 * The SCRAM dialog can always be fired (@functional). The owner, 2026-11-25: "I can't even scram my
 * project. I can't even click Sign with your passkey and stop." The button sat grey with nothing
 * saying why. This stops short of signing, since a real SCRAM would lock the shared stack.
 */
import { expect, test } from "./fixtures.js";

test.describe("@functional SCRAM dialog", () => {
  test("is ready to sign at once, says what is missing when it is not, and fits the window", async ({ page, journal }) => {
    // The top bar's SCRAM button opens the stop dialog on this screen; nothing navigates away (ee86d5a8, WEB-8).
    await page.getByRole("button", { name: "SCRAM", exact: true }).click();
    const dlg = page.getByRole("dialog", { name: "Pull SCRAM" });
    await expect(dlg).toBeVisible();
    // Stopping needs no passkey since 5d0259a8 (#198, "one-press SCRAM"): the button is "Stop now" and the reason is optional.
    const sign = dlg.getByRole("button", { name: "Stop now" });
    // Reason prefilled, organization counted: one press away.
    await expect(dlg.getByRole("textbox", { name: "Why (optional)" })).toHaveValue("Emergency stop.");
    await expect(sign).toBeEnabled({ timeout: 15000 });
    await expect(sign).toBeInViewport();
    await journal.step("scram-ready");
    // A missing choice is named next to the button.
    await dlg.getByRole("radio", { name: "One project" }).check();
    await expect(sign).toBeDisabled();
    await expect(dlg.getByText("Choose the project to stop, or choose the whole organization.")).toBeVisible();
    // A short window: the dialog scrolls, so Sign is still reachable.
    await dlg.getByRole("radio", { name: "The whole organization" }).check();
    await page.setViewportSize({ width: 1280, height: 520 });
    await sign.scrollIntoViewIfNeeded();
    await expect(sign).toBeInViewport();
    await expect(sign).toBeEnabled();
    await journal.step("scram-short-window");
    expect(journal.pageErrors).toEqual([]);
  });
});
