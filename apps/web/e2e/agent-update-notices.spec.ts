import { expect, test } from "@playwright/test";
import { json, mockApi } from "./mock-api.js";

for (const width of [1440, 390, 640]) test("a Control Rod restart notice leaves the Codex update clickable at " + width, async ({ page }) => {
  await page.setViewportSize({ width, height: width === 640 ? 320 : 880 });
  await mockApi(page);
  const restart = { running_commit: "a".repeat(40), checkout_commit: "b".repeat(40), latest_commit: "b".repeat(40), behind: 17 };
  await page.route("**/update-notice", (r) => r.fulfill(json(restart)));
  const codex = { agent: "codex", name: "Codex CLI", installed: "0.179.0", latest: "0.180.0", can_update: true };
  const waiting = { id: "aur_1", agents: ["codex"], state: "waiting", requested_at: new Date().toISOString() };
  const sent: unknown[] = [];
  await page.route("**/runtimes", (r) => r.fulfill(json({
    runtimes: [], pins: [], agent_updates: [codex], agent_update_request: sent.length ? waiting : undefined,
  })));
  await page.route("**/runtimes/agent-updates", (r) => {
    sent.push(r.request().postDataJSON());
    return r.fulfill(json(waiting));
  });

  await page.goto("/inbox");
  const agents = page.getByRole("region", { name: "1 agent update" });
  const app = page.getByRole("region", { name: "Control Rod update" });
  await expect(app).toContainText("controlrod stop && controlrod start");
  await expect(agents).toContainText("Codex CLI");
  await page.screenshot({ animations: "disabled", path: test.info().outputPath("notices-" + width + ".png") });
  // Even a partial overlap can hide the version or intercept the center of the button.
  const agentBox = (await agents.boundingBox())!;
  const appBox = (await app.boundingBox())!;
  expect(agentBox.y + agentBox.height).toBeLessThanOrEqual(appBox.y);
  await app.getByRole("button", { name: "Check again" }).click({ trial: true });
  await agents.getByRole("button", { name: "Update", exact: true }).click();
  await expect(page.getByRole("region", { name: "Updating agents" })).toBeVisible();
  expect(sent).toEqual([{ agents: ["codex"] }]);
  await app.getByRole("button", { name: "Check again" }).click({ trial: true });
});
