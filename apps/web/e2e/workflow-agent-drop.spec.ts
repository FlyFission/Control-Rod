/**
 * Any available agent can be dragged onto any stage of the workflow editor, and a stage that cannot
 * take it says why in one line. The keyboard path (select an agent, then Use it here) does the same.
 * Mocked API, no daemon: Claude Code is ready, so it is the project's author pick.
 *   pnpm exec playwright test e2e/workflow-agent-drop.spec.ts --project=chromium
 */
import { test, expect, type Page } from "@playwright/test";
import { mockApi } from "./mock-api.js";

const stage = (page: Page, id: string) => page.locator(`.wfe-stage[data-stage-id="${id}"]`);
const chip = (page: Page, name: string) => page.locator(".wfe-agent-chip", { hasText: name });
const agentSelect = (page: Page, id: string) => stage(page, id).locator(".wfe-stage-agent select");

test.beforeEach(async ({ page }) => {
  await mockApi(page);
  await page.goto("/workflow");
  await expect(stage(page, "check")).toBeVisible();
});

test("an agent dropped on a stage header runs that stage", async ({ page }) => {
  await stage(page, "check").scrollIntoViewIfNeeded();
  await chip(page, "Grok CLI").dragTo(stage(page, "check").locator(".wfe-stage-head"));
  await expect(agentSelect(page, "check")).toHaveValue("grok");
  await expect(stage(page, "check").locator(".wfe-seat-badge")).toContainText("Grok CLI");
  await expect(stage(page, "check").getByRole("status")).toHaveText("Grok CLI now runs Check.");
});

test("an agent dropped on a skill inside a stage gives the whole stage that agent", async ({ page }) => {
  await chip(page, "Codex").dragTo(stage(page, "plan").locator(".wfe-skill").first());
  await expect(agentSelect(page, "plan")).toHaveValue("codex");
  await expect(stage(page, "plan").locator(".wfe-skill-agent-display")).toContainText("Stage agent (Codex)");
});

test("the checker refuses the author's maker and says why", async ({ page }) => {
  await stage(page, "check").scrollIntoViewIfNeeded();
  await chip(page, "Claude Code").dragTo(stage(page, "check").locator(".wfe-stage-head"));
  await expect(stage(page, "check").getByRole("status")).toContainText("can't check the work blind");
  await expect(agentSelect(page, "check")).toHaveValue("");
});

test("review says it is the person's step", async ({ page }) => {
  await stage(page, "review").scrollIntoViewIfNeeded();
  await chip(page, "Codex").dragTo(stage(page, "review").locator(".wfe-stage-head"));
  await expect(stage(page, "review").getByRole("status")).toContainText("is your step");
});

test("select an agent, then Use it here on a stage", async ({ page }) => {
  await chip(page, "Antigravity").click();
  await stage(page, "author").getByRole("button", { name: "Use Antigravity here" }).click();
  await expect(agentSelect(page, "author")).toHaveValue("agy");
  await agentSelect(page, "author").selectOption("");
  await expect(stage(page, "author").getByRole("status")).toHaveText("Author now follows the project's pick.");
});

test("Brainstorm and Plan each keep the agent they are given, with no warning", async ({ page }) => {
  await agentSelect(page, "brainstorm").selectOption("agy");
  await agentSelect(page, "plan").selectOption("claude");
  await expect(stage(page, "plan").getByRole("status")).toHaveText("Claude Code now runs Plan.");
  await expect(stage(page, "brainstorm").locator(".wfe-seat-badge")).toContainText("Antigravity");
  await expect(page.getByText(/run is one agent/)).toHaveCount(0);
});
