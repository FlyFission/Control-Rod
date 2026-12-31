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
    await expect(list.locator(".chat-row").last()).toBeFocused();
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
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("Another draft");
  release.resolve();
  await expect(page.locator(".chat-rail .chat-row")).toHaveCount(3);
  await expect(input).toBeFocused();
  await expect(page).toHaveURL(/\/chat\/c1$/);
  expect(f.writes).toEqual(["DELETE /chat/threads/c3"]);
});

for (const failed of [false, true]) test("Stop before creation keeps a legacy parent unassigned when creation " + (failed ? "fails" : "succeeds"), async ({ page }) => {
  const f = await historyFixture(page, true);
  f.threads = [f.threads[0]!];
  const release = Promise.withResolvers<void>();
  let created = 0;
  await page.route("**/chat/threads", async route => {
    if (route.request().method() !== "POST") return route.fallback();
    created++;
    await release.promise;
    return route.fulfill(failed ? { status: 503 } : json({ id: "empty" }));
  });

  await page.goto("/chat/c0");
  await expect(page.getByRole("region", { name: "Unassigned chats" })).toContainText("Main planning");
  await page.getByRole("button", { name: "Start side chat" }).click();
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("Never start a turn");
  await input.press("Enter");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stopping…" })).toBeDisabled();
  const show = page.getByRole("button", { name: "Show request" });
  await show.focus();
  release.resolve();
  await expect(page.getByRole("button", { name: "Stopping…" })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("stopped.png") });
  const keys = () => page.evaluate(() => [localStorage, sessionStorage].flatMap(store =>
    Object.keys(store).filter(key => /^cr\.thread\.v1:.*"(c0|empty)"\]$/.test(key))));
  expect(await keys()).toEqual([]);
  await expect(page).toHaveURL(/\/chat$/);
  await expect(show).toBeFocused();
  await expect(input).toHaveValue("Never start a turn");
  await expect(page.locator("#side-chat-context")).toBeVisible();
  await show.press("Enter");
  await page.getByRole("button", { name: "Resume side draft" }).click();
  await expect(input).toHaveValue("Never start a turn");
  await page.reload();
  await expect(input).toHaveValue("");
  await expect(page.getByRole("region", { name: "Unassigned chats" })).toContainText("Main planning");
  expect(await keys()).toEqual([]);
  expect(created).toBe(1);
  expect(f.reads.every(id => id === "c0")).toBe(true);
  expect(f.writes).toEqual([]);
});

for (const phone of [false, true]) test("delete failure beside row two and filtered recovery on " + (phone ? "phone" : "desktop"), async ({ page }) => {
  if (phone) await page.setViewportSize({ width: 390, height: 844 });
  const f = await historyFixture(page);
  f.threads.push(...Array.from({ length: 96 }, (_, i) => ({ id: "other" + i, title: "Other " + i })));
  await page.route("**/chat/threads/c1", route => route.fulfill({ status: 503 }), { times: 1 });
  await page.goto("/chat/c0");
  if (phone) await page.getByRole("button", { name: "History" }).click();
  const list = page.locator(phone ? ".chat-panel" : ".chat-rail");
  const trigger = list.getByRole("button", { name: "Delete Survey" });
  const confirm = list.getByRole("button", { name: "Delete for good" });
  await trigger.press("Enter");
  await confirm.press("Enter");
  const alert = list.getByRole("alert");
  await expect(alert).toBeAttached();
  await page.screenshot({ path: test.info().outputPath(phone ? "phone-error.png" : "desktop-error.png"), animations: "disabled" });
  await expect(alert).toBeInViewport({ ratio: 1 });
  await expect(list.getByRole("group", { name: "Delete Survey" })).toContainText("Couldn’t confirm deletion");
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await expect(confirm).toBeFocused();
  const scan = await new AxeBuilder({ page }).include(phone ? ".chat-panel" : ".chat-rail").analyze();
  expect(scan.violations.filter(v => v.impact === "critical" || v.impact === "serious")).toEqual([]);
  await confirm.press("Escape");
  await expect(alert).toHaveCount(0);
  const search = list.getByRole("searchbox");
  await search.fill("Survey");
  await trigger.press("Enter");
  await confirm.press("Enter");
  await expect(list).toContainText("No matching");
  await expect(search).toBeFocused();
  expect(f.writes).toEqual(["DELETE /chat/threads/c1"]);
});

test("missing request consumes just its marker, including on reload", async ({ page }) => {
  await historyFixture(page);
  await page.addInitScript(() => {
    if (location.pathname === "/chat/c2" && !history.state?.custom) history.replaceState({
      ...history.state, custom: "preserve", __TSR_index: 5, key: "test", __TSR_key: "test",
      showRequest: { user: "ben", scope: '["software",""]', thread: "c2", turn: "missing" },
    }, "");
  });
  await page.goto("/chat/c2");
  const notice = page.getByText("Original request unavailable in this view.");
  await expect(notice).toBeVisible();
  const state = await page.evaluate(() => history.state);
  expect(state.showRequest).toBeUndefined();
  expect(state).toMatchObject({ custom: "preserve", __TSR_index: 5, __TSR_key: "test" });
  await page.reload();
  await expect(page.getByRole("article", { name: "Milestones" })).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test("background history refresh preserves origin focus until access is denied", async ({ page }) => {
  const f = await historyFixture(page);
  await page.clock.install();
  await page.goto("/chat/c3");
  const origin = page.getByRole("navigation", { name: "Side chat" });
  const show = origin.getByRole("button", { name: "Show request" });
  await show.focus();
  const release = Promise.withResolvers<void>();
  await page.route("**/chat/threads", async route => {
    await release.promise;
    await route.fallback();
  });
  async function refresh() {
    await page.clock.fastForward(6000);
    const requested = page.waitForRequest("**/chat/threads");
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await requested;
  }
  await refresh();
  await page.clock.fastForward(100);
  await expect(show).toBeFocused();
  const response = page.waitForResponse("**/chat/threads");
  release.resolve();
  await response;
  await page.clock.fastForward(100);
  await expect(show).toBeFocused();
  f.status = 503;
  await refresh();
  const retry = origin.getByRole("button", { name: "Retry" });
  await expect(retry).toBeVisible();
  const denied = Promise.withResolvers<void>();
  await page.route("**/chat/threads", async route => {
    await denied.promise;
    await route.fulfill({ status: 403 });
  });
  await retry.press("Enter");
  await expect(retry).toBeDisabled();
  await expect(origin).not.toContainText("Milestones");
  denied.resolve();
  await expect(origin).toContainText("Original chat unavailable");
  await expect(origin).not.toContainText("Milestones");
  await expect(origin.getByRole("button")).toHaveCount(0);
});

test("stopping a delayed creation respects newer edits and navigation", async ({ page }) => {
  const f = await historyFixture(page, true);
  const release = Promise.withResolvers<void>();
  await page.route("**/chat/threads", async route => {
    if (route.request().method() !== "POST") return route.fallback();
    await release.promise;
    return route.fulfill(json({ id: "unused" }));
  });
  await page.goto("/chat/c0");
  await page.getByRole("button", { name: "Start side chat" }).click();
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("First draft");
  await input.press("Enter");
  await input.fill("Changed while sending");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.locator(".chat-row").filter({ hasText: "Survey" }).click();
  await input.fill("Independent draft");
  release.resolve();
  await expect(page.getByRole("button", { name: "Stopping…" })).toHaveCount(0);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("Independent draft");
  await expect(page).toHaveURL(/\/chat\/c1$/);
  await page.goBack();
  await expect(input).toHaveValue("Changed while sending");
  expect(f.writes).toEqual([]);
});

test("deleting the only saved chat leaves focus in history search", async ({ page }) => {
  const f = await historyFixture(page);
  f.threads = [f.threads[0]!];
  await page.goto("/chat");
  const rail = page.locator(".chat-rail");
  await rail.getByRole("button", { name: "Delete Main planning" }).press("Enter");
  await rail.getByRole("button", { name: "Delete for good" }).press("Enter");
  await expect(rail).toContainText("No recent chats");
  await expect(rail.getByRole("searchbox")).toBeFocused();
});

test("identity change clears origin and ignores a late deletion failure", async ({ page }) => {
  const f = await historyFixture(page);
  await page.clock.install();
  await page.goto("/chat/c3");
  await expect(page.getByRole("button", { name: "Show request" })).toBeVisible();
  const release = Promise.withResolvers<void>();
  await page.route("**/chat/threads/c1", async route => {
    await release.promise;
    await route.fulfill({ status: 503 });
  });
  await page.getByRole("button", { name: "Delete Survey" }).press("Enter");
  const pending = page.waitForRequest(r => r.method() === "DELETE");
  await page.getByRole("button", { name: "Delete for good" }).press("Enter");
  await pending;
  await page.route("**/auth/session", route => route.fulfill(json({ registered: true, signed_in: true, user: "second" })));
  f.threads = [{ id: "c1", title: "Second account" }];
  await page.clock.fastForward(6000);
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator(".chat-row").filter({ hasText: "Second account" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Side chat" })).toHaveCount(0);
  const response = page.waitForResponse("**/chat/threads/c1");
  release.resolve();
  await response;
  await page.clock.fastForward(100);
  await expect(page.locator(".chat-rail")).not.toContainText(/Survey|Milestones|confirm deletion/);
  await expect(page.getByRole("button", { name: "Show request" })).toHaveCount(0);
});

for (const phone of [false, true]) test("deleting the open chat focuses the new composer on " + (phone ? "phone" : "desktop"), async ({ page }) => {
  if (phone) await page.setViewportSize({ width: 390, height: 844 });
  await historyFixture(page);
  await page.goto("/chat/c0");
  if (phone) await page.getByRole("button", { name: "History" }).click();
  const list = page.locator(phone ? ".chat-panel" : ".chat-rail");
  await list.getByRole("button", { name: "Delete Main planning" }).press("Enter");
  await list.getByRole("button", { name: "Delete for good" }).press("Enter");
  await expect(page).toHaveURL(/\/chat$/);
  await expect(page.getByRole("textbox", { name: "Message" })).toBeFocused();
});

test("a submitted but refused first turn retains only navigation IDs and offers manual retry", async ({ page }) => {
  const f = await historyFixture(page, true);
  await page.route("**/chat/threads", route => route.request().method() === "POST"
    ? route.fulfill(json({ id: "refused" })) : route.fallback());
  await page.route("**/chat/threads/refused", route => route.fulfill(json({ id: "refused", turns: [], proposals: [] })));
  let starts = 0;
  await page.route("**/chat/threads/refused/turns", route => {
    starts++;
    return route.fulfill({ status: 409 });
  });
  await page.goto("/chat/c0");
  await page.getByRole("button", { name: "Start side chat" }).click();
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("A refused request");
  await input.press("Enter");
  await expect(page.getByText("Not sent", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(input).toHaveValue("A refused request");
  expect(starts).toBe(1);
  expect(f.writes).toEqual([]);
  const saved = await page.evaluate(() => ["c0", "refused"].map(id =>
    JSON.parse(localStorage.getItem("cr.thread.v1:" + JSON.stringify(["ben", id]))!)));
  const scope = '["software",""]';
  expect(saved).toEqual([{ scope }, { scope, origin: { thread: "c0", turn: "t0" } }]);
});
