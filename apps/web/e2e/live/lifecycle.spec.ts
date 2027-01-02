/**
 * Functional pass (@functional): one card's whole life on the real stack, in each browser, with a
 * screenshot and an axe WCAG 2.2 AA scan at every step a person stops at.
 *
 * capture (in the project's data lane) -> intake drafts two packages -> release (passkey) -> author run ->
 * pre-check held for an independent runtime -> owner override (passkey) -> pre-check passes ->
 * accept (passkey) -> Accepted. Then the dependent package becomes releasable.
 */
import { expect, test } from "./fixtures.js";
import { addCard, card, column, decisionsOf, drawer, openBoard, openCase, SCOPE_REQUEST, showBoard, signOverride, switchFromChatToBoard, packages } from "./flows.js";

test.describe("@functional card lifecycle", () => {
  test("a request goes from a typed line to an accepted package", async ({ page, journal, stack, owner }) => {
    await page.getByRole("button", { name: "Hide guide" }).click();
    await journal.step("board");
    const before = new Set((await packages(page, stack)).map((p) => p.id));

    const request = `${SCOPE_REQUEST} (lifecycle)`;
    await addCard(page, request);
    await journal.step("capture-added");

    await expect.poll(async () => (await packages(page, stack)).filter((p) => !before.has(p.id)).length, { timeout: 60000 }).toBe(2);
    const fresh = (await packages(page, stack)).filter((p) => !before.has(p.id));
    const survey = fresh.find((p) => p.id.endsWith("-SURVEY"))!.id;
    const sow = fresh.find((p) => p.id.endsWith("-SOW"))!.id;
    await expect(column(page, "Ready").locator(".bd-card", { hasText: survey })).toBeVisible({ timeout: 30000 });
    await journal.step("intake-drafted");

    await card(page, survey).locator(".bd-title").click();
    const release = drawer(page).getByRole("button", { name: "Yes, start it", exact: true });
    await expect(release).toBeVisible();
    await journal.step("review-drawer-draft");
    const asked = owner.ceremonies.length;
    await release.click();
    await expect.poll(() => owner.ceremonies.length).toBe(asked + 1);
    await expect.poll(async () => (await decisionsOf(page, stack, survey)).map((d) => d.kind)).toEqual(["release"]);
    await page.keyboard.press("Escape");

    await openCase(page, stack, survey);
    // The hold is said in plain words since #430 (2ab768ce): the author cannot check its own card and no other agent is ready.
    await expect(page.getByText(/so it can't also check it, and no other agent is ready/).filter({ visible: true }).first()).toBeVisible({ timeout: 30000 });
    await journal.step("precheck-held");
    // The board's next step for a held pre-check is the hold, not "Return for revision" (the card reads "Check waiting: ..." since #250, 063d08b7).
    await page.goto(stack.url + "/board");
    await expect(card(page, survey), "the board says the pre-check is held").toContainText(/Check waiting/, { timeout: 30000 });
    await openCase(page, stack, survey);
    await signOverride(page);
    await page.getByRole("tab", { name: "Review", exact: true }).click();
    await expect(page.getByRole("region", { name: "Pre-check", exact: true }).getByText("pass", { exact: true })).toBeVisible({ timeout: 60000 });
    await journal.step("precheck-passed");

    // The card's page leads with the one step to take, above the tabs; the decision is signed there.
    const accept = page.locator("#decide").getByRole("button", { name: "Accept", exact: true });
    await expect(accept).toBeVisible({ timeout: 30000 });
    await accept.click();
    await expect.poll(async () => (await decisionsOf(page, stack, survey)).map((d) => d.kind)).toEqual(["release", "accept"]);
    await page.getByRole("tab", { name: "Review", exact: true }).click();
    await expect(page.getByRole("region", { name: "Decisions" }).getByRole("listitem").filter({ hasText: /Accept, version 1, by/ })).toBeVisible({ timeout: 30000 });
    await journal.step("accepted-case");

    await openBoard(page, stack);
    await expect(column(page, "Accepted").locator(".bd-card", { hasText: survey })).toBeVisible({ timeout: 30000 });
    await journal.step("board-accepted");

    // The dependent package now has its input accepted: releasing it must be open.
    await card(page, sow).locator(".bd-title").click();
    await expect(drawer(page).getByRole("button", { name: "Yes, start it", exact: true })).toBeEnabled();

    // Every decision this person made on the way is in the log, with the signature the record holds.
    await page.goto(stack.url + "/decisions");
    await page.getByRole("searchbox", { name: "Search decisions" }).fill(survey);
    await expect(page.getByRole("button", { name: "Released version 1" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Let the check run on the author's own agent" })).toBeVisible();
    await page.getByRole("button", { name: "Accepted version 1" }).click();
    await expect(page.getByText("Signed with a passkey.")).toBeVisible();
    expect(await journal.step("decisions")).toEqual([]);
    expect(journal.pageErrors).toEqual([]);
  });

  test("normal launch opens Chat even without a model, and Code opens the Board", async ({ page, journal, stack }) => {
    await page.goto(stack.url + "/");
    await switchFromChatToBoard(page, stack);
    await showBoard(page);
    await expect(page.getByRole("button", { name: "+ Quick add" })).toBeVisible();
    expect(journal.pageErrors).toEqual([]);
  });
});
