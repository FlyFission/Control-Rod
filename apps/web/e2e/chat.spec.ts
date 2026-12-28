import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { json, mockApi } from "./mock-api.js";

async function mockChatApp(page: Page) {
  await mockApi(page);
  await page.route("**/*", async route => {
    if (route.request().resourceType() !== "document") return route.fallback();
    const response = await route.fetch();
    const body = (await response.text()).replace("<head>", '<head><meta name="controlrod-chat" content="enabled">');
    return route.fulfill({ response, body });
  });
}

test("an unmarked installation never probes Chat, even on a stale link", async ({ page }) => {
  await mockApi(page);
  const requests: string[] = [];
  page.on("request", req => {
    if (req.resourceType() !== "document" && new URL(req.url()).pathname.startsWith("/chat/")) requests.push(req.url());
  });
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Places" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Destination" })).toHaveCount(0);
  await page.goto("/chat/stale");
  await expect(page.getByRole("link", { name: "Open the Board" })).toBeVisible();
  expect(requests).toEqual([]);
});

test("a private question, passage and retained draft at both widths", async ({ page }) => {
  await mockChatApp(page);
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
      return route.fulfill({ contentType: "text/event-stream", body: frames.map(e => "data: " + JSON.stringify({ ...e, turnId: turn.turnId }) + "\n\n").join("") });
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
  await mockChatApp(page);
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

test("depth and model are explicit, one-turn choices on desktop and mobile", async ({ page }) => {
  await mockChatApp(page);
  const requests: Record<string, unknown>[] = [];
  await page.route("**/chat/**", async route => {
    const req = route.request();
    if (req.resourceType() === "document") return route.fallback();
    const path = new URL(req.url()).pathname;
    if (path === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "local-main", challenge: true, challenger: "local-second" }));
    if (path === "/chat/threads/thread") return route.fulfill(json({ turns: [], proposals: [] }));
    if (path === "/chat/threads/thread/turns") {
      requests.push(req.postDataJSON());
      return route.fulfill(json({ turnId: "solo" }));
    }
    if (path === "/chat/turns/solo/events") {
      const frames = [{ seq: 1, kind: "delta", text: "Recorded answer" }, { seq: 2, kind: "finished", text: "", state: "completed" }];
      return route.fulfill({ contentType: "text/event-stream", body: frames.map(e => "data: " + JSON.stringify({ ...e, turnId: "solo" }) + "\n\n").join("") });
    }
    throw new Error("Unexpected Chat request " + path);
  });
  await page.goto("/chat/thread");
  const button = (name: RegExp) => page.getByRole("button", { name });
  await button(/^Depth · Auto/).click();
  await expect(button(/^council/i)).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath("desktop-depth.png") });
  await button(/^quick/i).click();
  await button(/^Model · Local/).click();
  await button(/^local-second/).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await button(/^Model · Local · local-second/).click();
  await page.screenshot({ path: test.info().outputPath("phone-model.png") });
  await page.keyboard.press("Escape");
  await button(/^Depth · Quick/).click();
  await page.screenshot({ path: test.info().outputPath("phone-depth.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.keyboard.press("Escape");
  expect(requests).toHaveLength(0);
  const message = page.getByRole("textbox", { name: "Message" });
  await message.fill("What is a candidate?");
  await message.press("Enter");
  await expect(page.getByText("Recorded answer")).toBeVisible();
  expect(requests[0]).toMatchObject({ seat: "challenger", depth: "quick" });
  expect(requests[0]).not.toHaveProperty("model");
  await expect(button(/^Depth · Auto/)).toBeVisible();
  await expect(button(/^Model · Local · local-main/)).toBeVisible();
  await button(/^Second opinion/).click();
  await expect(page.getByText(/local-main receives the original question/)).toBeVisible();
  await page.keyboard.press("Escape");
  await button(/^Private proposal/).click();
  await page.getByLabel("Title", {exact:true}).fill("Resolve the question");
  await page.getByLabel("Brief", {exact:true}).fill("Ask for the missing evidence.");
  await button(/^Preview proposal/).click();
  const [download] = await Promise.all([page.waitForEvent("download"), button(/^Download text/).click()]);
  expect(download.suggestedFilename()).toBe("control-rod-brief.txt");
  const contents = (await import("node:fs")).readFileSync(await download.path(), "utf8");
  expect(contents).toEqual("Resolve the question\n\nAsk for the missing evidence.");
  expect(requests).toHaveLength(1);
});

for (const end of ["reopen", "stop"] as const) {
  test(`a disconnected answer releases the composer after ${end}`, async ({ page }) => {
    await mockChatApp(page);
    let state: "running" | "completed" | "cancelled" = "running";
    let reads = 0;
    let snapshots = 0;
    await page.route("**/chat/**", async route => {
      const req = route.request();
      if (req.resourceType() === "document") return route.fallback();
      const path = new URL(req.url()).pathname;
      if (path === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "local-main", challenge: true, challenger: "local-second" }));
      if (path === "/chat/threads/t") {
        snapshots++;
        const turn = { turnId: "one", parentTurnId: null, question: "Find the reference", depth: "grounded", model: "local-main",
          seq: 1, state, citations: [], answer: state === "completed" ? "No matching passages" : "" };
        return route.fulfill(json({ turns: [turn], proposals: [] }));
      }
      if (path === "/chat/turns/one/events") {
        reads++;
        return route.fulfill({ contentType: "text/event-stream", body: "" });
      }
      if (path === "/chat/turns/one/cancel" && end === "stop") {
        state = "cancelled";
        return route.fulfill(json({ state }));
      }
      throw new Error("Unexpected Chat request " + path);
    });
    await page.goto("/chat/t");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const input = page.getByRole("textbox", { name: "Message" });
    await expect(button("Reconnect")).toBeVisible();
    expect(reads).toBe(3);
    await expect.poll(() => snapshots).toBeGreaterThan(1);
    const before = snapshots;
    if (end === "reopen") {
      await page.getByRole("link", { name: "Code", exact: true }).click();
      await expect(page).toHaveURL(/\/$/);
      state = "completed";
      await page.getByRole("link", { name: "Chat", exact: true }).click();
      await expect(page.getByText("No matching passages")).toBeVisible();
      await expect(button("Second opinion")).toHaveCount(0);
    } else {
      await button("Stop").click();
      await expect(page.getByText("Stopped", { exact: true })).toBeVisible();
    }
    await expect.poll(() => snapshots).toBeGreaterThan(before);
    await expect(button("Reconnect")).toHaveCount(0);
    await input.fill("Next question");
    await expect(button("Send ↑")).toBeEnabled();
    expect(reads).toBe(3);
  });
}
