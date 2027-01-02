import { expect, test, type Page } from "@playwright/test";
import { connectedStream, json, mockApi, noPlaces } from "./mock-api.js";

const question = "Flag changed inputs before a project goes to review.";
const answer = "Show each changed input beside the deliverables that use it.";
const brief = "Preserve the reviewer’s notes when an input changes.";

async function start(page: Page) {
  await mockApi(page);
  await connectedStream(page);
  const posts: string[] = [];
  await page.addInitScript(() => localStorage.setItem("cr.mode", "software"));
  await page.route("**/*", async route => {
    const req = route.request();
    if (req.resourceType() === "document") {
      const response = await route.fetch();
      return route.fulfill({ response, body: (await response.text()).replace("<head>", '<head><meta name="controlrod-chat" content="enabled">') });
    }
    const path = new URL(req.url()).pathname;
    if (path.endsWith("/place")) return route.fulfill(noPlaces);
    if (req.method() === "POST") {
      posts.push(path);
      if (path === "/captures") return route.fulfill(json({ id: "cap1" }));
    }
    if (path === "/repos") return route.fulfill(json({ local: [], github: [] }));
    if (path === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "Local", challenge: false }));
    if (path === "/chat/threads") return route.fulfill(json({ threads: [{ id: "t", title: question }] }));
    if (path === "/chat/threads/t") return route.fulfill(json({
      id: "t", turns: [
        { turnId: "hidden", model: "Local", state: "completed", question: "Earlier idea", answer: "Private version", citations: [] },
        { turnId: "now", model: "Local", state: "completed", question, answer, citations: [] },
      ],
      proposals: [
        { turnId: "now", title: "Review notes", state: "held", body: brief },
        { turnId: "now", title: "Discarded", state: "withdrawn", body: "Withdrawn version" },
        { turnId: "hidden", title: "Other version", state: "held", body: "Other version" },
      ],
    }));
    return route.fallback();
  });
  await page.goto("/chat/t");
  return posts;
}

for (const width of [1440, 390]) test("only reviewed text reaches Code at " + width, async ({ page }) => {
  await page.setViewportSize({ width, height: 880 });
  const posts = await start(page);
  const open = page.getByRole("button", { name: "Open in Code" });
  await open.click();
  const dialog = page.getByRole("dialog");
  const objective = dialog.locator("textarea").first();
  await expect(objective).toHaveValue(question);
  await expect(dialog.getByText(/This answer was local/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Add brief/ })).toHaveCount(1);
  await dialog.getByText("+ Add answer").click();
  await expect(objective).toHaveValue(question + "\n\n" + answer);
  await dialog.getByRole("button", { name: "Choose a repository" }).click();
  await expect(dialog.getByRole("combobox", { name: "Repository", exact: true })).toBeFocused();
  await dialog.getByText("Cancel").click();
  await open.click();
  await expect(objective).toHaveValue(question);
  await dialog.getByText(/Add brief/).click();
  await expect(objective).toHaveValue(question + "\n\n" + brief);
  expect(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth)).toBe(true);
  expect(posts).toEqual([]);
  await page.screenshot({ animations: "disabled", path: test.info().outputPath("handoff-" + width + ".png") });
  await objective.fill("Implement change tracking.\n\n" + brief);
  const request = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/captures"));
  await dialog.getByRole("button", { name: "Add card" }).click();
  const body = (await request).postDataJSON();
  expect(body.text.split("\n\n").slice(1)).toEqual(["Implement change tracking.", brief]);
  expect(posts).toEqual(["/captures"]);
  await expect(page).toHaveURL(/\/$/);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("Private version");
});

test("drop a live model into Code and save the reviewed roles without starting work", async ({ page }) => {
  const posts = await start(page);
  await page.route("**/runtimes", route => route.fulfill(json({ runtimes: [
    { runtime: "claude", ready: true, version: "2.1.0", login_checked: false, models: ["default", "sonnet"] },
    { runtime: "codex", ready: true, models: ["default", "o3"] },
  ] })));
  await page.getByRole("button", { name: "Open in Code" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "More settings" }).click();
  const models = dialog.getByRole("combobox", { name: "Model to assign" });
  await models.selectOption("claude/sonnet");
  await dialog.getByText("Drag to a role").dragTo(dialog.getByRole("button", { name: "Assign to author" }));
  await expect(dialog.locator("#author-model")).toHaveValue("sonnet");
  await dialog.getByText("Ready · 2.1.0").click();
  await expect(dialog.getByText("Login unverified").first()).toBeVisible();
  await models.selectOption("codex/o3");
  await dialog.getByRole("button", { name: "Assign to checker" }).press("Enter");
  await expect(dialog.locator("#checker-model")).toHaveValue("o3");
  await dialog.getByRole("button", { name: "Save as my defaults" }).click();
  const defaults = await page.evaluate(() => localStorage.getItem("cr.work-defaults.software")!);
  expect(JSON.parse(defaults)).toMatchObject({ author: { model: "sonnet" }, checker: { model: "o3" } });
  expect(defaults).not.toContain(question);
  expect(posts).toEqual([]);
});
