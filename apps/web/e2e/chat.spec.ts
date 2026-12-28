import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { json, mockApi } from "./mock-api.js";

test("a private question, passage and retained draft at both widths", async ({ page }) => {
  await mockApi(page);
  const writes: string[] = [];
  const citation = { title: "Field notes", quote: "The indicator was amber.", locator: "L2", revision: "rev", digest: "digest" };
  const turn = { turnId: "first", parentTurnId: null, question: "Which indicator?", answer: "The amber one. [1]", model: "test-model", depth: "grounded", seq: 3, citations: [citation], state: "completed" };
  let done = false;
  await page.route("**/chat/**", async route => {
    const req = route.request();
    if (req.resourceType() === "document") return route.fallback();
    const path = new URL(req.url()).pathname;
    if (req.method() !== "GET") writes.push(path);
    if (path === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "test-model", challenge: false }));
    if (path === "/chat/threads") return route.fulfill(json({ id: "thread" }));
    if (path === "/chat/threads/thread") return route.fulfill(json({ turns: done ? [turn] : [], proposals: [] }));
    if (path === "/chat/threads/thread/turns") return route.fulfill(json({ turnId: turn.turnId }));
    if (path === "/chat/turns/first/events") {
      done = true;
      const frames = [{ seq: 1, kind: "source", text: citation.title, citation }, { seq: 2, kind: "delta", text: turn.answer }, { seq: 3, kind: "finished", text: "", state: "completed" }];
      return route.fulfill({ contentType: "text/event-stream", body: frames.map(e => "data: " + JSON.stringify(e) + "\n\n").join("") });
    }
    throw new Error("Unexpected Chat request " + path);
  });
  await page.goto("/chat");
  const input = page.getByRole("textbox", { name: "Message" });
  await expect(input).toBeFocused();
  await page.screenshot({ path: test.info().outputPath("desktop.png") });
  await input.fill("/research");
  await input.press("Enter");
  await page.getByLabel("Paste or review text").fill(citation.quote);
  await page.getByRole("button", { name: "Attach text" }).click();
  await page.keyboard.press("Escape");
  await input.fill(turn.question);
  await input.press("Enter");
  await expect(page.getByText(turn.answer, { exact: true })).toBeVisible();
  await input.fill("An unsent draft");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: test.info().outputPath("phone.png") });
  await page.getByRole("button", { name: /Field notes/ }).click();
  await expect(page.locator("mark")).toHaveText(citation.quote);
  await page.keyboard.press("Escape");
  await expect(input).toHaveValue("An unsent draft");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const scan = await new AxeBuilder({ page }).include(".chat-page").analyze();
  expect(scan.violations.filter(v => v.impact === "critical" || v.impact === "serious")).toEqual([]);
  await page.getByRole("link", { name: "Code", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.getByRole("link", { name: "Chat", exact: true }).click();
  await expect(input).toHaveValue("An unsent draft");
  expect(writes).toEqual(["/chat/threads", "/chat/threads/thread/turns"]);
});

test("neutral launch opens Chat, explicit Board and card routes stay in Code", async ({ page }) => {
  await mockApi(page);
  await page.route("**/chat/capabilities", route => route.fulfill(json({ enabled: true, model: "local", challenge: false })));
  await page.goto("/?launch=1");
  await expect(page.getByRole("textbox", { name: "Message" })).toBeFocused();
  await page.goto("/board");
  await expect(page).toHaveURL(/\/$/);
  await page.goto("/packages/WP-0007#runs");
  await page.getByRole("link", { name: "Ask in Chat" }).click();
  const input = page.getByRole("textbox", { name: "Message" });
  await expect(input).toHaveValue("");
  await input.fill("/code");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/packages\/WP-0007#runs$/);
});
