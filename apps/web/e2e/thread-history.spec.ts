import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { json, mockApi, noPlaces } from "./mock-api.js";

const target = "Turbine inspection instructions for the north site";
const titles = ["Main planning", "Survey", "Milestones", target];
async function historyFixture(page: Page, legacy = false) {
  await mockApi(page);
  await page.route("**/auth/session", route => route.fulfill(json({ registered: true, signed_in: true, user: "reader" })));
  await page.addInitScript(skipRoot => {
    localStorage.setItem("cr.rail:reader", JSON.stringify({ width: 200, collapsed: false }));
    for (let i = skipRoot ? 1 : 0; i < 4; i++) {
      const key = "cr.thread.v1:" + JSON.stringify(["reader", "c" + i]);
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
    if (path.endsWith("/place")) return route.fulfill(noPlaces);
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
    localStorage.setItem('cr.resume:["reader","software",""]', "c2");
    localStorage.setItem('cr.thread.v1:["reader","c2"]', JSON.stringify({ scope: '["software","other"]' }));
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
      const key = 'cr.thread.v1:["reader","child"]';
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
      showRequest: { user: "reader", scope: '["software",""]', thread: "c2", turn: "missing" },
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
  await page.getByRole("textbox", { name: "Message" }).fill("First viewer draft");
  f.reads.length = 0;
  await page.clock.fastForward(6000);
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator(".chat-row").filter({ hasText: "Second account" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Side chat" })).toHaveCount(0);
  const response = page.waitForResponse("**/chat/threads/c1");
  release.resolve();
  await response;
  await page.clock.fastForward(100);
  expect(f.reads).toEqual([]);
  await expect(page.getByText("Chat unavailable in this workspace")).toBeVisible();
  await expect(page.locator(".chat-rail")).not.toContainText(/Survey|Milestones|confirm deletion/);
  await expect(page.getByRole("button", { name: "Show request" })).toHaveCount(0);
  await expect(page.getByText("First viewer draft")).toHaveCount(0);
  await page.getByRole("link", { name: "New chat" }).click();
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("");
});

for (const destination of ["page", "rail", "own chat"]) test("first navigation after a viewer change via " + destination, async ({ page }) => {
  const f = await historyFixture(page);
  await page.clock.install();
  await page.goto("/chat/c3");
  const input = page.getByRole("textbox", { name: "Message" });
  await expect(page.getByText("Review the schedule.")).toBeVisible();
  await input.fill("First viewer draft");

  const oldReads: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/chat/threads/c3") oldReads.push(request.method());
  });
  f.threads = [{ id: "c1", title: "Second account" }];
  await page.route("**/auth/session", route => route.fulfill(json({ registered: true, signed_in: true, user: "second" })));
  await page.route("**/chat/threads/c3", route => route.fulfill({ status: 404 }));
  await page.route("**/chat/threads/c1", route => route.fulfill(json({ id: "c1", proposals: [], turns: [
    { turnId: "own", parentTurnId: null, question: "New question", answer: "New answer", model: "Local",
      state: "completed", depth: "auto", seq: 2, citations: [] },
  ] })));
  await page.clock.fastForward(6000);
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  const blocked = page.getByText("Chat unavailable in this workspace");
  const own = page.getByRole("button", { name: /^Second account/ });
  await expect(blocked).toBeVisible();
  await expect(own).toBeVisible();
  await expect(page.locator(".user-chip-name")).toHaveText("second");
  expect(oldReads).toEqual([]);

  if (destination === "page") await page.getByRole("link", { name: "New chat" }).click();
  else if (destination === "rail") await page.getByRole("button", { name: "+ New chat" }).click();
  else await own.click();
  async function checkDestination() {
    await expect(page).toHaveURL(destination === "own chat" ? /\/chat\/c1$/ : /\/chat$/);
    await expect(input).toHaveValue("");
    if (destination === "own chat") await expect(page.getByText("New answer")).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/Review the schedule|Turbine inspection|First viewer draft/);
    expect(oldReads).toEqual([]);
  }
  await checkDestination();
  await page.goBack();
  await expect(page).toHaveURL(/\/chat\/c3$/);
  await expect(blocked).toBeVisible();
  expect(oldReads).toEqual([]);
  await page.goForward();
  await checkDestination();
  await page.goto("/chat/c1?direct=1");
  await expect(page.getByText("New answer")).toBeVisible();
  await expect(input).toHaveValue("");
  expect(oldReads).toEqual([]);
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
  await expect(page.getByRole("status").filter({ hasText: "Chat deleted." })).toBeAttached();
  await expect(page.getByRole("textbox", { name: "Message" })).toBeFocused();
});

test("a submitted but refused first turn retains only navigation IDs and offers manual retry", async ({ page }) => {
  await historyFixture(page, true);
  await page.route("**/chat/threads", route => route.request().method() === "POST"
    ? route.fulfill(json({ id: "refused" })) : route.fallback());
  await page.route("**/chat/threads/refused", route => route.fulfill(json({ id: "refused", turns: [], proposals: [] })));
  const writes: string[] = [];
  page.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith("/chat/") && !path.endsWith("/place") && req.method() !== "GET") writes.push(req.method() + " " + path);
  });
  await page.route("**/chat/threads/refused/turns", route => {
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
  expect(writes).toEqual(["POST /chat/threads", "POST /chat/threads/refused/turns"]);
  const saved = await page.evaluate(() => ["c0", "refused"].map(id =>
    JSON.parse(localStorage.getItem("cr.thread.v1:" + JSON.stringify(["reader", id]))!)));
  const scope = '["software",""]';
  expect(saved).toEqual([{ scope }, { scope, origin: { thread: "c0", turn: "t0" } }]);
});

for (const phase of ["Sending", "Reconnecting"]) test(`rail pauses Answering while ${phase}`, async ({ page }) => {
  await historyFixture(page);
  const accept = Promise.withResolvers<void>();
  const interrupt = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const events = "**/chat/turns/followup/events?after=*";
  await page.route("**/chat/threads/c1/turns", async route => {
    await accept.promise;
    await route.fulfill(json({ turnId: "followup" }));
  });
  await page.route("**/chat/turns/followup", route => route.fulfill(json({ turnId: "followup", parentTurnId: "t1",
    question: "Which survey?", model: "Local", answer: "", state: "running", depth: "auto", seq: 0, citations: [] })));
  await page.route(events, async route => {
    await finish.promise;
    await route.fulfill({ contentType: "text/event-stream",
      body: 'data: {"seq":1,"turnId":"followup","kind":"finished","state":"completed","text":""}\n\n' });
  });
  if (phase === "Reconnecting") await page.route(events, async route => {
    await interrupt.promise;
    await route.fulfill({ status: 503 });
  }, { times: 1 });

  await page.goto("/chat/c1");
  const rail = page.getByRole("navigation", { name: "Conversations" });
  const row = rail.locator(".chat-row").filter({ hasText: "Survey" });
  await expect(row).toContainText("Side chat");
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("Which survey?");
  const submitted = page.waitForRequest("**/chat/threads/c1/turns");
  await input.press("Enter");
  await submitted;
  try {
    if (phase === "Sending") {
      await expect(page.getByText("Sending", { exact: true })).toBeVisible();
      await expect(rail).not.toContainText("Answering");
    }
    const started = page.waitForRequest(events);
    accept.resolve();
    await started;
    await expect(row).toContainText("Answering");
    if (phase === "Reconnecting") {
      const retry = page.waitForRequest(events);
      interrupt.resolve();
      await retry;
      await expect(page.locator(".chat-state")).toContainText("Reconnecting");
      await expect(rail).not.toContainText("Answering");
    }
  } finally {
    accept.resolve();
    interrupt.resolve();
    finish.resolve();
  }
  await expect(rail).not.toContainText("Answering");
});

test("rejected paste explains the problem and a valid retry clears it", async ({ page }) => {
  await historyFixture(page);
  await page.goto("/chat");
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("/sources");
  await input.press("Enter");
  const title = page.getByLabel("Source title");
  await title.fill("x".repeat(513));
  await page.getByLabel("Paste text").fill("Synthetic note");
  const attach = page.getByRole("button", { name: "Attach text" });
  await attach.click();
  await expect(page.getByRole("alert")).toContainText("Use a short title");
  await title.fill("Notes");
  await attach.click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByText("Notes", { exact: true }).first()).toBeVisible();
});

for (const recovery of ["manual", "visible", "online"]) test("pending stream after disconnect stays quiet on " + recovery, async ({ page }) => {
  await historyFixture(page);
  const events = "**/chat/turns/recover/events?after=*";
  const release = Promise.withResolvers<void>();
  let attempts = 0;
  await page.route("**/chat/turns/recover", route => route.fulfill(json({ turnId: "recover", parentTurnId: "t1",
    question: "Continue", model: "Local", answer: "", state: "running", depth: "auto", seq: 0, citations: [] })));
  await page.route("**/chat/threads/c1/turns", route => route.fulfill(json({ turnId: "recover" })));
  await page.route(events, async route => {
    if (++attempts <= 3) return route.fulfill({ status: 503 });
    await release.promise;
    await route.fulfill({ status: 503 });
  });
  await page.goto("/chat/c1");
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("Continue");
  await input.press("Enter");
  const reconnect = page.getByRole("button", { name: "Reconnect", exact: true });
  await expect(reconnect).toBeVisible({ timeout: 10000 });
  const rail = page.locator(".chat-rail");
  await expect(rail).not.toContainText("Answering");
  const retry = page.waitForRequest(events);
  if (recovery === "manual") await reconnect.click();
  else await page.evaluate(kind => {
    if (kind === "online") window.dispatchEvent(new Event("online"));
    else document.dispatchEvent(new Event("visibilitychange"));
  }, recovery);
  await retry;
  try {
    await expect(reconnect).toHaveCount(0);
    await expect(rail).not.toContainText("Answering");
    await expect(page.locator(".chat-state")).toContainText("Reconnecting");
    await page.getByRole("button", { name: /^Main planning/ }).click();
    await expect(page.getByRole("article", { name: "Main planning" })).toBeVisible();
    await expect(page.getByText("Another chat is still being answered")).toHaveCount(0);
  } finally { release.resolve(); }
  await expect.poll(() => attempts, { timeout: 10000 }).toBe(6);
  await expect(rail).not.toContainText("Answering");
});

test("an unassigned chat shows activity only after acknowledgement", async ({ page }) => {
  await historyFixture(page, true);
  const accept = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  await page.route("**/chat/threads/c0/turns", async route => {
    await accept.promise;
    await route.fulfill(json({ turnId: "active" }));
  });
  await page.route("**/chat/turns/active/events?after=*", async route => {
    await finish.promise;
    await route.fulfill({ contentType: "text/event-stream",
      body: 'data: {"seq":1,"turnId":"active","kind":"finished","state":"completed","text":""}\n\n' });
  });
  await page.goto("/chat/c0");
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("More");
  await input.press("Enter");
  await expect(page.getByText("Sending", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Survey/ }).click();
  await expect(page.getByRole("article", { name: "Survey" })).toBeVisible();
  const banner = page.getByText("Another chat is still being answered");
  const row = page.locator(".chat-row").filter({ hasText: "Main planning" });
  try {
    await expect.soft(banner).toHaveCount(0);
    accept.resolve();
    await expect(banner).toBeVisible();
    await expect(row).toContainText("Answering");
  } finally { accept.resolve(); finish.resolve(); }
  await expect(banner).toHaveCount(0);
  await expect(row).not.toContainText("Answering");
});

test("filtering during deletion keeps the rejection announced without stealing focus", async ({ page }) => {
  await historyFixture(page);
  const release = Promise.withResolvers<void>();
  await page.route("**/chat/threads/c1", async route => {
    await release.promise;
    await route.fulfill({ status: 503 });
  });
  await page.goto("/chat/c0");
  await page.getByRole("button", { name: "Delete Survey" }).click();
  const pending = page.waitForRequest(r => r.method() === "DELETE");
  await page.getByRole("button", { name: "Delete for good" }).click();
  await pending;
  const search = page.getByRole("searchbox");
  await search.fill("Milestones");
  release.resolve();
  await expect(page.locator(".chat-rail").getByRole("alert")).toContainText("Couldn’t confirm deletion");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("Milestones");
  await page.getByRole("button", { name: "Delete Milestones" }).click();
  await expect(page.locator(".chat-rail").getByRole("alert")).toHaveCount(0);
});

test("successful deletion announces and clears only the deleted shortcut", async ({ page }) => {
  await historyFixture(page);
  await page.goto("/chat");
  await expect(page.getByRole("button", { name: "Delete Survey" })).toBeVisible();
  await page.evaluate(() => {
    sessionStorage.setItem('cr.thread.v1:["reader","c1"]', localStorage.getItem('cr.thread.v1:["reader","c1"]')!);
    localStorage.setItem('cr.resume:["reader","software",""]', "c1");
    localStorage.setItem('cr.resume:["reader","software",""]:c1', "task");
    localStorage.setItem('cr.resume:["reader","software",""]:c0', "keep");
  });
  await page.getByRole("button", { name: "Delete Survey" }).click();
  await page.getByRole("button", { name: "Delete for good" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Chat deleted." })).toBeAttached();
  expect(await page.evaluate(() => {
    const key = 'cr.thread.v1:["reader","c1"]';
    const resume = 'cr.resume:["reader","software",""]';
    return [localStorage.getItem(key), sessionStorage.getItem(key), localStorage.getItem(resume),
      localStorage.getItem(resume + ":c1"), localStorage.getItem(resume + ":c0")];
  })).toEqual([null, null, null, null, "keep"]);
  await expect(page.locator(".chat-row").filter({ hasText: "Milestones" })).toContainText("Origin not listed");
});

test("a foreign origin makes no history request on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await historyFixture(page);
  await page.addInitScript(() => localStorage.setItem('cr.thread.v1:["reader","c0"]', JSON.stringify({ scope: "elsewhere" })));
  const history: string[] = [];
  page.on("request", req => { if (new URL(req.url()).pathname === "/chat/threads") history.push(req.method()); });
  await page.goto("/chat/c1");
  await expect(page.getByText("Original chat unavailable here.")).toBeVisible();
  await expect(page.getByRole("article", { name: "Survey" })).toBeVisible();
  expect(history).toEqual([]);
});

test("long question keeps a short article name and full readable text", async ({ page }) => {
  await historyFixture(page);
  const question = "Read this " + "sample ".repeat(300) + "last";
  await page.route("**/chat/threads/c0", route => route.fulfill(json({ id: "c0", proposals: [], turns: [
    { turnId: "long", question, answer: "Done", model: "Local", state: "completed", depth: "auto", seq: 2, citations: [], parentTurnId: null },
  ] })));
  await page.goto("/chat/c0");
  const article = page.getByRole("article", { name: /^Read this/ });
  await expect(article).toContainText(question);
  expect((await article.getAttribute("aria-label"))!.length).toBeLessThan(200);
});

for (const change of ["project", "mode", "viewer", "second tab"]) test("late creation stays with its original " + change, async ({ page, context }) => {
  await historyFixture(page);
  const projects = [{ id: "other", name: "Other project", mode: "software" }];
  await page.route("**/workspace/projects", route => route.fulfill(json(projects)));
  const release = Promise.withResolvers<void>();
  await page.route("**/chat/threads", async route => {
    if (route.request().method() !== "POST") return route.fallback();
    await release.promise;
    await route.fulfill(json({ id: "late" }));
  });
  const requests: string[] = [];
  page.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith("/chat/threads/late")) requests.push(req.method() + " " + path);
  });
  await page.clock.install();
  await page.goto("/chat/c0");
  await page.getByRole("button", { name: "Start side chat" }).click();
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("Original side draft");
  const pending = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/chat/threads"));
  await input.press("Enter");
  await pending;
  if (change === "second tab") {
    const second = await context.newPage();
    await second.route("**/second", route => route.fulfill({ contentType: "text/html", body: "<title>Second tab</title>" }));
    await second.goto("/second");
    await second.evaluate(data => {
      localStorage.setItem("cr.projects.v1:reader", JSON.stringify(data));
      localStorage.setItem("cr.active-project:reader", "other");
    }, projects);
  }
  if (change === "viewer") {
    await page.route("**/auth/session", route => route.fulfill(json({ registered: true, signed_in: true, user: "second" })));
  }
  await page.evaluate(kind => {
    if (kind === "project") localStorage.setItem("cr.active-project:reader", "other");
    if (kind === "mode") {
      localStorage.setItem("cr.mode", "capital-projects");
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("cr.thread.")) throw new Error("Blocked");
        write.call(this, key, value);
      };
    }
  }, change);
  async function refresh() {
    await page.clock.fastForward(6000);
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  }
  if (change !== "second tab") await refresh();
  if (change === "viewer") await expect(page.getByRole("navigation", { name: "Side chat" })).toHaveCount(0);
  const response = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/chat/threads"));
  release.resolve();
  await response;
  await page.clock.fastForward(200);
  await expect(input).toBeEnabled();
  await expect(page).toHaveURL(/\/chat$/);
  expect(requests).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('cr.thread.v1:["reader","late"]'))).toBeNull();
  await expect(input).toHaveValue("");
  if (change !== "viewer") {
    await page.evaluate(() => {
      localStorage.removeItem("cr.active-project:reader");
      localStorage.setItem("cr.mode", "software");
    });
    await refresh();
    await page.getByRole("button", { name: /^Main planning/ }).click();
    await page.getByRole("button", { name: "Resume side draft" }).click();
    await expect(input).toHaveValue("Original side draft");
  }
});

test("missing viewer makes no private chat reads", async ({ page }) => {
  const f = await historyFixture(page);
  await page.route("**/auth/session", r => r.fulfill(json({ signed_in: true, registered: true })));
  const reads: string[] = [];
  page.on("request", r => { if (r.url().includes("/chat/threads")) reads.push(r.url()); });
  await page.goto("/chat/c1");
  await expect(page.locator("h1").first()).toBeVisible();
  expect(f.reads).toEqual([]);
  expect(reads).toEqual([]);
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveCount(0);
});

test("a deletion denied with 401 rechecks the session without claiming success", async ({ page }) => {
  await historyFixture(page);
  await page.goto("/chat/c0");
  await page.getByRole("button", { name: "Delete Survey" }).click();
  await page.route("**/chat/threads/c1", route => route.fulfill({ status: 401 }));
  const session = page.waitForResponse("**/auth/session");
  await page.getByRole("button", { name: "Delete for good" }).click();
  await session;
  await expect(page.locator(".chat-rail").getByRole("alert")).toContainText("Couldn’t confirm deletion");
  await expect(page.getByText("Chat deleted.")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('cr.thread.v1:["reader","c1"]'))).toBeTruthy();
});

test("a pending table lookup never advertises an assistant answer", async ({ page }) => {
  await historyFixture(page);
  const release = Promise.withResolvers<void>();
  await page.route("**/chat/threads/c0/turns", route => route.fulfill(json({ turnId: "lookup" })));
  await page.route("**/chat/turns/lookup/events?after=*", async route => {
    await release.promise;
    await route.fulfill({ contentType: "text/event-stream",
      body: 'data: {"seq":1,"turnId":"lookup","kind":"finished","state":"completed","text":""}\n\n' });
  });
  await page.goto("/chat/c0");
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("/sources");
  await input.press("Enter");
  await page.getByLabel("Source title").fill("sample.tsv");
  await page.getByLabel("Paste text").fill("key\tvalue\nred\tapple");
  await page.getByRole("button", { name: "Attach text" }).click();
  await page.keyboard.press("Escape");
  await input.fill("red");
  await input.press("Enter");
  try {
    await expect(page.locator(".chat-state")).toContainText("Looking up the selected row");
    await expect(page.locator(".chat-rail")).not.toContainText("Answering");
  } finally { release.resolve(); }
});

test("a running chat with blocked placement storage stays in its original project", async ({ page, context }) => {
  await historyFixture(page, true);
  const projects = [{ id: "other", name: "Other", mode: "software" }];
  await page.route("**/workspace/projects", route => route.fulfill(json(projects)));
  const second = await context.newPage();
  await second.route("**/second", route => route.fulfill({ contentType: "text/html", body: "<title>Second tab</title>" }));
  await second.goto("/second");
  const release = Promise.withResolvers<void>();
  await page.route("**/chat/threads", route => route.request().method() === "POST"
    ? route.fulfill(json({ id: "child" })) : route.fallback());
  await page.route("**/chat/threads/child", route => route.fulfill(json({ id: "child", turns: [], proposals: [] })));
  await page.route("**/chat/threads/child/turns", route => route.fulfill(json({ turnId: "active" })));
  await page.route("**/chat/turns/active/events?after=*", async route => {
    await release.promise;
    await route.fulfill({ contentType: "text/event-stream",
      body: 'data: {"seq":1,"turnId":"active","kind":"finished","state":"completed","text":""}\n\n' });
  });
  await page.goto("/chat");
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("Keep this here");
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("cr.thread.")) throw new Error("Full");
      write.call(this, key, value);
    };
  });
  const started = page.waitForRequest("**/chat/turns/active/events?after=*");
  await input.press("Enter");
  await started;
  const banner = page.getByRole("link", { name: "Another chat is still being answered" });
  try {
    await page.getByRole("button", { name: /^Main planning/ }).click();
    await expect(banner).toBeVisible();
    await second.evaluate(data => {
      localStorage.setItem("cr.projects.v1:reader", JSON.stringify(data));
      localStorage.setItem("cr.active-project:reader", "other");
    }, projects);
    await page.getByRole("button", { name: "+ New chat" }).first().click();
    await expect(page).toHaveURL(/\/chat$/);
    await expect(page.getByRole("button", { name: /^Survey/ })).toHaveCount(0);
    await expect(banner).toHaveCount(0);
    await second.evaluate(() => localStorage.removeItem("cr.active-project:reader"));
    await page.getByRole("button", { name: /^Main planning/ }).click();
    await expect(banner).toBeVisible();
  } finally { release.resolve(); }
});

for (const change of [false, true]) test("reconnect during a session refresh " + (change ? "drops the previous reader" : "resumes the current reader"), async ({ page }) => {
  await page.clock.install();
  await historyFixture(page);
  const release = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const events = "**/chat/turns/current/events?after=*";
  const reads: string[] = [];
  await page.route("**/chat/threads/c1/turns", route => route.fulfill(json({ turnId: "current" })));
  await page.route("**/chat/turns/current", route => {
    reads.push("snapshot");
    return route.fulfill(json({ turnId: "current", question: "Continue", parentTurnId: "t1", state: "running",
      model: "Local", depth: "auto", answer: "Saved text", citations: [], seq: 1 }));
  });
  await page.route(events, async route => {
    reads.push(new URL(route.request().url()).search);
    await finish.promise;
    await route.fulfill({ contentType: "text/event-stream",
      body: 'data: {"seq":2,"turnId":"current","kind":"finished","state":"completed","text":""}\n\n' });
  });
  await page.goto("/chat/c1");
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("Continue");
  await input.press("Enter");
  await expect.poll(() => reads.slice()).toEqual(["?after=0"]);
  await page.route("**/auth/session", async route => {
    await release.promise;
    return change ? route.fulfill(json({ registered: true, signed_in: true, user: "second" })) : route.fallback();
  });
  try {
    await page.clock.fastForward(6000);
    const pending = page.waitForRequest("**/auth/session");
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await pending;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.locator(".chat-state")).toContainText("Reconnecting");
    await expect(page.locator(".chat-rail")).not.toContainText("Answering");
    release.resolve();
    if (change) {
      await expect(page.getByText("Chat unavailable in this workspace")).toBeVisible();
      await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
      await expect(page.locator("body")).not.toContainText("Saved text");
      expect(reads).toEqual(["?after=0"]);
    } else {
      await expect(page.getByText("Saved text")).toBeVisible();
      await expect.poll(() => reads.slice()).toEqual(["?after=0", "snapshot", "?after=1"]);
    }
  } finally {
    release.resolve();
    finish.resolve();
  }
});

test("old responses cannot restore history, content or drafts when another viewer opens the same ID", async ({ page }) => {
  await page.clock.install();
  const fixture = await historyFixture(page);
  await page.goto("/chat/c0");
  const input = page.getByRole("textbox", { name: "Message" });
  await expect(page.getByText("Review the schedule.")).toBeVisible();
  await input.fill("Old draft");
  const late = Promise.withResolvers<void>();
  const fresh = Promise.withResolvers<void>();
  const reads: string[] = [];
  let switched = false;
  await page.route("**/chat/threads", async route => {
    if (switched) return route.fulfill(json({ threads: [{ id: "c0", title: "New title" }] }));
    await late.promise;
    await route.fulfill(json({ threads: fixture.threads }));
  });
  await page.route("**/chat/threads/c0", async route => {
    const answer = switched ? "New answer" : "Late answer";
    reads.push(answer);
    await (switched ? fresh : late).promise;
    await route.fulfill(json({ id: "c0", proposals: [], turns: [
      { turnId: "t0", parentTurnId: null, question: "Question", answer, model: "Local",
        depth: "auto", state: "completed", seq: 2, citations: [] },
    ] }));
  });
  async function refresh() {
    await page.clock.fastForward(6500);
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  }
  try {
    const history = page.waitForRequest("**/chat/threads");
    await refresh();
    await history;
    await expect.poll(() => reads.slice()).toEqual(["Late answer"]);
    switched = true;
    await page.route("**/auth/session", route => route.fulfill(json({ registered: true, signed_in: true, user: "second" })));
    await refresh();
    await expect(page.getByText("Chat unavailable in this workspace")).toBeVisible();
    const own = page.getByRole("button", { name: /^New title/ });
    await expect(own).toBeVisible();
    late.resolve();
    await page.getByRole("link", { name: "New chat" }).click();
    await expect(input).toHaveValue("");
    expect(reads).toEqual(["Late answer"]);
    await own.click();
    await expect.poll(() => reads.slice()).toEqual(["Late answer", "New answer"]);
    const prior = /Review the schedule|Late answer|Main planning/;
    await expect(page.locator("body")).not.toContainText(prior);
    fresh.resolve();
    await expect(page.getByText("New answer")).toBeVisible();
    await expect(input).toHaveValue("");
    await expect(page.locator("body")).not.toContainText(prior);
    await expect(own).toBeVisible();
  } finally {
    late.resolve();
    fresh.resolve();
  }
});

test("a browser that has never seen these chats groups them where the server filed them", async ({ page }) => {
  const f = await historyFixture(page);
  await page.addInitScript(() => {
    for (let i = 0; i < 4; i++) localStorage.removeItem("cr.thread.v1:" + JSON.stringify(["reader", "c" + i]));
  });
  const place = { mode: "software" };
  Object.assign(f.threads[0]!, { place });
  Object.assign(f.threads[1]!, { place: { ...place, origin: { thread: "c0", turn: "t0" } } });
  Object.assign(f.threads[2]!, { place: { mode: "capital-projects" } });
  await page.goto("/chat/c1");
  const filed = page.getByRole("region", { name: "Project threads" });
  await expect(filed).toContainText("Main planning");
  await expect(filed).toContainText("Survey");
  await expect(filed).toContainText("1 branch");
  await expect(page.getByRole("region", { name: "Unassigned chats" })).toContainText(target);
  await expect(page.getByText("Milestones")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "← Main planning" })).toBeVisible();
});
