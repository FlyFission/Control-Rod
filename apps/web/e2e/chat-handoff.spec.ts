import { expect, test, type Page } from "@playwright/test";
import { json, mockApi } from "./mock-api.js";

const question = "Flag changed inputs before a project goes to review.";
const answer = "Show each changed input beside the deliverables that use it.";
const brief = "Preserve the reviewer’s notes when an input changes.";

async function start(page: Page) {
  await mockApi(page);
  const posts: string[] = [];
  await page.addInitScript(() => localStorage.setItem("cr.mode", "software"));
  await page.route("**/*", async route => {
    const req = route.request();
    if (req.resourceType() === "document") {
      const response = await route.fetch();
      return route.fulfill({ response, body: (await response.text()).replace("<head>", '<head><meta name="controlrod-chat" content="enabled">') });
    }
    const path = new URL(req.url()).pathname;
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
  await page.screenshot({ animations: "disabled", path: test.info().outputPath("draft-" + width + ".png") });
  expect(posts).toEqual([]);
  await objective.fill("Implement change tracking.\n\n" + brief);
  const request = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/captures"));
  await dialog.getByRole("button", { name: "Add card" }).click();
  const body = (await request).postDataJSON();
  expect(body.text.split("\n\n").slice(1)).toEqual(["Implement change tracking.", brief]);
  expect(posts).toEqual(["/captures"]);
  await expect(page).toHaveURL(/\/$/);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("Private version");
});
