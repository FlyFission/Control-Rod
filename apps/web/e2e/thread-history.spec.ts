import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { json, mockApi } from "./mock-api.js";

const target = "Turbine inspection instructions for the north site";
const titles = ["Main planning", "Survey", "Milestones", target];
async function historyFixture(page: Page, legacy = false) {
  await mockApi(page);
  await page.addInitScript(skipRoot => {
    localStorage.setItem("cr.rail:ben", JSON.stringify({ width: 200, collapsed: false }));
    for (let i = skipRoot ? 1 : 0; i < 4; i++) {
      const key = "cr.thread.v1:" + JSON.stringify(["ben", "c" + i]);
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
        scope: JSON.stringify(["software", ""]),
        origin: i ? { thread: "c" + (i - 1), turn: "t" + (i - 1) } : undefined,
      }));
    }
  }, legacy);
  const fixture = {
    status: 200, threads: titles.map((title, i) => ({ id: "c" + i, title })),
    writes: [] as string[], reads: [] as string[], sibling: false,
  };
  await page.route(/\/chat(?:\/.*)?$/, async route => {
    const req = route.request();
    if (req.resourceType() === "document") {
      const response = await route.fetch();
      return route.fulfill({ response, body: (await response.text()).replace("<head>", '<head><meta name="controlrod-chat" content="enabled">') });
    }
    const path = new URL(req.url()).pathname;
    if (req.method() !== "GET") fixture.writes.push(req.method() + " " + path);
    if (path === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "Local", challenge: false }));
    if (path === "/chat/threads") return fixture.status === 200
      ? route.fulfill(json({ threads: fixture.threads })) : route.fulfill({ status: fixture.status });
    const id = path.split("/").at(-1)!;
    if (req.method() === "DELETE") {
      fixture.threads = fixture.threads.filter(t => t.id !== id);
      return route.fulfill(json({ deleted: true }));
    }
    fixture.reads.push(id);
    const i = titles.findIndex((_, index) => "c" + index === id);
    if (i < 0) return route.fulfill({ status: 404 });
    const turn = { turnId: "t" + i, parentTurnId: null, question: titles[i], model: "Local",
      state: "completed", depth: "auto", seq: 2, citations: [], answer: "Review the schedule." };
    const turns = fixture.sibling && i === 2 ? [turn, { ...turn, turnId: "alt", question: "Revised milestones" }] : [turn];
    return route.fulfill(json({ id, turns, proposals: [] }));
  });
  return fixture;
}

for (const phone of [false, true]) test.describe(phone ? "Phone history" : "Narrow rail", () => {
  test.use({ hasTouch: phone, viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
  test("search flattens matches and deletion identifies exactly one nested chat", async ({ page }) => {
    const fixture = await historyFixture(page);
    await page.goto("/chat/c0");
    if (phone) await page.getByRole("button", { name: "History" }).tap();
    const list = phone ? page.locator(".chat-panel") : page.getByRole("navigation", { name: "Conversations" });
    await expect(list.getByRole("heading", { level: phone ? 3 : 2, name: /Workspace/ })).toBeVisible();
    if (!phone) expect((await page.locator("#cr-rail").boundingBox())!.width).toBeCloseTo(200, 0);
    const search = list.getByRole("searchbox", { name: "Find a conversation" });
    await search.fill("Turbine");
    await expect(list.locator(".chat-row")).toHaveCount(1);
    await expect(list.locator(".thread-child")).toHaveCount(0);
    await expect(list.locator(".chat-row")).toContainText("Side chat");
    await search.clear();
    await expect(list.locator(".thread-child")).toHaveCount(3);
    const trigger = list.getByRole("button", { name: "Delete " + target });
    const title = list.locator(".chat-row").filter({ hasText: target });
    if (!phone) {
      await trigger.hover();
      await page.locator("#cr-rail").screenshot({ path: test.info().outputPath("rail-hover.png") });
    }
    // Measure both controls in one frame while the phone panel slides in.
    const bounds = await trigger.evaluate(el => {
      const title = el.parentElement!.querySelector(".chat-row")!.getBoundingClientRect();
      const button = el.getBoundingClientRect();
      return { gap: button.left - title.right, size: Math.min(button.width, button.height) };
    });
    expect(bounds.gap).toBeGreaterThanOrEqual(0);
    expect(bounds.size).toBeGreaterThanOrEqual(44);
    if (phone) await trigger.tap();
    else await trigger.press("Enter");
    const group = list.getByRole("group", { name: "Delete " + target });
    await expect(group.getByText(target, { exact: true })).toBeVisible();
    const keep = group.getByRole("button", { name: "Keep" });
    await expect(keep).toBeFocused();
    expect(await group.evaluate(el => el.scrollWidth <= el.clientWidth && el.clientWidth > 120)).toBe(true);
    const confirm = group.getByRole("button", { name: "Delete for good" });
    await expect(confirm).toHaveAccessibleDescription(target);
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: test.info().outputPath(phone ? "phone-delete.png" : "rail-delete.png"), animations: "disabled" });
    const scan = await new AxeBuilder({ page }).include(phone ? ".chat-panel" : ".chat-rail").analyze();
    expect(scan.violations.filter(v => v.impact === "critical" || v.impact === "serious")).toEqual([]);
    if (phone) await keep.tap();
    else await keep.press("Escape");
    await expect(trigger).toBeFocused();
    expect(fixture.writes).toEqual([]);
    if (phone) {
      await trigger.tap();
      await confirm.tap();
    } else {
      await trigger.press("Enter");
      await page.keyboard.press("Tab");
      await expect(confirm).toBeFocused();
      await page.keyboard.press("Enter");
    }
    await expect(title).toHaveCount(0);
    await expect(list.locator(".chat-row")).toHaveCount(3);
    expect(fixture.writes).toEqual(["DELETE /chat/threads/c3"]);
    await expect(page).toHaveURL(/\/chat\/c0$/);
  });
});

test("Show request focuses one named turn once without replacing the sibling draft", async ({ page }) => {
  const fixture = await historyFixture(page);
  fixture.sibling = true;
  await page.goto("/chat/c2");
  const input = page.getByRole("textbox", { name: "Message" });
  await expect(page.getByRole("article", { name: "Revised milestones" })).toBeVisible();
  await input.fill("Sibling draft");
  const rail = page.locator(".chat-rail");
  await rail.locator(".chat-row").filter({ hasText: target }).click();
  await page.getByRole("button", { name: "Show request" }).press("Enter");
  const original = page.getByRole("article", { name: "Milestones", exact: true });
  await expect(original).toBeFocused();
  await expect(input).toHaveValue("");
  const state = await page.evaluate(() => history.state);
  expect(state.showRequest).toBeUndefined();
  expect(state.__TSR_index).toBeGreaterThan(0);
  await rail.locator(".chat-row").filter({ hasText: target }).click();
  await page.goBack();
  await expect(input).toHaveValue("Sibling draft");
  await expect(original).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("article", { name: "Revised milestones" })).toBeVisible();
  await expect(input).toBeFocused();
  expect(fixture.writes).toEqual([]);
});

test("history failure can retry, while an unlisted parent has no lookup or inferred status", async ({ page }) => {
  const f = await historyFixture(page);
  f.status = 503;
  await page.goto("/chat/c3");
  const origin = page.getByRole("navigation", { name: "Side chat" });
  await expect(origin).toContainText("Couldn’t load recent chats");
  f.status = 200;
  await origin.getByRole("button", { name: "Retry" }).click();
  await expect(origin).toContainText("Milestones");
  f.threads = [f.threads[3]!, ...Array.from({ length: 99 }, (_, i) => ({ id: "old" + i, title: "Other " + i }))];
  await page.reload();
  await expect(origin).toContainText("100 recent chats");
  await expect(origin.getByRole("button")).toHaveCount(0);
  await expect(origin).not.toContainText("Milestones");
  expect(f.reads.every(id => id === "c3")).toBe(true);
});

test("a stale resume key and another project's placement cannot expose a title", async ({ page }) => {
  const f = await historyFixture(page);
  f.threads = [f.threads[2]!];
  await page.addInitScript(() => {
    localStorage.setItem('cr.resume:["ben","software",""]', "c2");
    localStorage.setItem('cr.thread.v1:["ben","c2"]', JSON.stringify({ scope: '["software","other"]' }));
  });
  await page.goto("/chat");
  await expect(page.getByText("No recent chats to show here.")).toBeVisible();
  await expect(page.getByText(/Milestones/)).toHaveCount(0);
  await page.goto("/chat/c2");
  await expect(page.getByText("Chat unavailable in this workspace")).toBeVisible();
  await expect(page.getByText(/Milestones/)).toHaveCount(0);
  expect(f.reads).toEqual([]);
});

for (const tab of [true, false]) test(tab ? "quota fallback survives reload in this tab" : "blocked storage never promises a saved link", async ({ page }) => {
  const fixture = await historyFixture(page);
  await page.addInitScript(allowTab => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (value !== "{" && key.endsWith('"child"]') && (!allowTab || this === localStorage)) throw new DOMException("Full", "QuotaExceededError");
      write.call(this, key, value);
    };
  }, tab);
  await page.route("**/chat/threads", route => route.request().method() === "POST"
    ? route.fulfill(json({ id: "child" })) : route.fallback());
  const turn = { turnId: "side", parentTurnId: null, question: "Child question", answer: "Child answer",
    model: "Local", state: "completed", depth: "auto", seq: 2, citations: [] };
  await page.route("**/chat/threads/child", route => route.fulfill(json({ id: "child", turns: [turn], proposals: [] })));
  await page.route("**/chat/threads/child/turns", route => {
    fixture.threads.push({ id: "child", title: turn.question });
    return route.fulfill(json({ turnId: "side" }));
  });
  await page.route("**/chat/turns/side/events?after=*", route => route.fulfill({ contentType: "text/event-stream",
    body: 'data: {"turnId":"side","seq":1,"kind":"finished","state":"completed","text":""}\n\n' }));
  await page.goto("/chat/c0");
  await page.getByRole("button", { name: "Start side chat" }).click();
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill(turn.question);
  await input.press("Enter");
  await expect(page.getByText(turn.answer)).toBeVisible();
  const show = page.getByRole("button", { name: "Show request" });
  if (tab) {
    await expect(page.getByText("Link back saved only in this tab.")).toBeVisible();
    await expect(show).toBeVisible();
    await page.evaluate(() => {
      const key = 'cr.thread.v1:["ben","child"]';
      localStorage.setItem(key, "{");
      if (!sessionStorage.getItem(key)) throw new Error("Missing tab link");
    });
    await page.reload();
    await expect(show).toBeVisible();
    await expect(page.getByText("Link back saved only in this tab.")).toBeVisible();
  } else {
    await expect(page.getByText(/Could not save the link/)).toBeVisible();
    await expect(show).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Unassigned chats" })).toContainText(turn.question);
  }
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toMatch(/Child question|Child answer|Main planning/);
});

test("a delayed delete acknowledgement does not replace the next chat", async ({ page }) => {
  const f = await historyFixture(page);
  const release = Promise.withResolvers<void>();
  await page.route("**/chat/threads/c3", async route => {
    if (route.request().method() === "DELETE") await release.promise;
    await route.fallback();
  });
  await page.goto("/chat/c3");
  await page.getByRole("button", { name: "Delete " + target }).click();
  await page.getByText("Delete for good").click();
  await page.locator(".chat-row").filter({ hasText: "Survey" }).click();
  await expect(page.getByRole("article", { name: "Survey" })).toBeVisible();
  release.resolve();
  await expect(page.locator(".chat-rail .chat-row")).toHaveCount(3);
  await expect(page).toHaveURL(/\/chat\/c1$/);
  expect(f.writes).toEqual(["DELETE /chat/threads/c3"]);
});

test("opening a legacy chat keeps it unassigned and Stop before creation starts no turn", async ({ page }) => {
  const f = await historyFixture(page, true);
  f.threads = [f.threads[0]!];
  const release = Promise.withResolvers<void>();
  await page.route("**/chat/threads", async route => {
    if (route.request().method() !== "POST") return route.fallback();
    await release.promise;
    return route.fulfill(json({ id: "empty" }));
  });
  await page.route("**/chat/threads/empty", route => route.fulfill(json({ id: "empty", turns: [], proposals: [] })));
  await page.goto("/chat/c0");
  await expect(page.getByRole("region", { name: "Unassigned chats" })).toContainText("Main planning");
  await page.getByRole("button", { name: "Start side chat" }).click();
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("Never start a turn");
  await input.press("Enter");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stopping…" })).toBeDisabled();
  release.resolve();
  await expect(page).toHaveURL(/\/chat\/empty$/);
  await expect(page.getByText("Stopped", { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("stopped.png") });
  await expect(page.locator(".chat-rail .chat-row")).toHaveCount(1);
  await expect(page.locator(".chat-rail")).not.toContainText("Never start");
  expect(f.writes).toEqual([]);
});
