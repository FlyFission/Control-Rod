import { expect, test } from "@playwright/test";
import { json, mockApi } from "./mock-api.js";

for (const width of [1440, 390]) {
  test(`preview a handoff and inspect the card record at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await mockApi(page);
    const spec = {
      schema_version: "1.0.0", name: "Superpowers", lanes: [], preset: "superpowers",
      stages: [["brainstorm", "intake"], ["plan", "intake"], ["author", "author"], ["check", "pre-check"]]
        .map(([id, role]) => ({ id, label: id!.charAt(0).toUpperCase() + id!.slice(1), role, built: true, allowFallback: false, skills: [] })),
    };
    const skill = { lane: "team", skill: "test-first", digest: "sha256:" + "a".repeat(64), commit: "a".repeat(40), agent: null, forked: false };
    const runs = [
      { eventId: "new", role: "author", at: "Dec 30, 10:15", workflow: "Superpowers", skill_versions: [skill] },
      { eventId: "check", role: "pre-check", at: "Dec 30, 10:10", workflow: "Superpowers", problem: "Review pack unavailable" },
      { eventId: "old", role: "author", at: "Dec 30, 10:04", workflow: "Superpowers", skill_versions: [{ ...skill, digest: "earlier" }] },
    ];
    await page.route("**/workflows/spec?*", r => r.fulfill(json({ spec, saved: true })));
    await page.route("**/workflows/packages/WP-0007/log", r => r.fulfill(json({ packageId: "WP-0007", runs })));
    await page.goto("/workflow");
    const preview = page.locator(".wfe-run-preview");
    await expect(page.getByText(/In force:/).first()).toBeVisible();
    await page.locator('.wfe-stage[data-stage-id="plan"] .wfe-stage-agent select').selectOption("codex");
    await preview.locator("summary").first().focus();
    await page.keyboard.press("Enter");
    await expect(preview).toContainText("3 runs → 4 runs");
    await expect(preview.getByText("Planning · Codex")).toBeVisible();
    await expect(preview.getByText(/Held/)).toBeVisible();
    await preview.scrollIntoViewIfNeeded();
    await expect(preview).toBeInViewport();
    expect(await preview.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("preview.png") });
    await page.getByRole("button", { name: "Undo workflow change" }).click();
    await expect(preview).not.toContainText("Before edits");
    await page.goto("/workflow?package=WP-0007");
    await expect(preview).toContainText("2 runs");
    await expect(preview).not.toContainText("Planning ·");
    const log = page.getByRole("region", { name: "Recorded card skill versions" });
    await expect(log).toContainText("team/test-first · digest");
    await expect(log).toContainText("Review pack unavailable");
    await log.getByText("Skill versions (1)").first().click();
    await expect(log.getByText("Digest " + skill.digest)).toBeVisible();
    await log.scrollIntoViewIfNeeded();
    expect(await log.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("log.png") });
  });
}
