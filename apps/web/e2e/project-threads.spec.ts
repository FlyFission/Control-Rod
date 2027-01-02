import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { json, mockApi, noPlaces } from "./mock-api.js";

test("project threads keep drafts, request links and follow-ups separate", async ({ page }) => {
  await mockApi(page);
  await page.route("**/auth/session", route => route.fulfill(json({ registered: true, signed_in: true, user: "reader" })));
  const projects = [{ id: "north", name: "North Station", mode: "software" }, { id: "south", name: "South", mode: "software" }];
  await page.route("**/workspace/projects", r => r.fulfill(json(projects)));
  await page.addInitScript(data => {
    localStorage.setItem("cr.projects.v1:reader", JSON.stringify(data));
    if (!localStorage.getItem("cr.active-project:reader")) localStorage.setItem("cr.active-project:reader", "north");
  }, projects);
  type Saved = { turnId: string; question: string; parentTurnId: string | null; answer: string };
  const threads = new Map<string, Saved[]>();
  const sent: Record<string, unknown>[] = [];
  const answers = [
    "Start with the inspection record. Check the open findings before scheduling a walkdown.",
    "Group the release notes by audience and flag any migration steps.",
    "Bring the latest drawing and a copy of the inspection checklist.",
    "Record the drawing revision, location and owner for each finding.",
  ];
  await page.route("**/*", async route => {
    const req = route.request();
    if (req.resourceType() === "document") {
      const response = await route.fetch();
      return route.fulfill({ response, body: (await response.text()).replace("<head>", '<head><meta name="controlrod-chat" content="enabled">') });
    }
    const path = new URL(req.url()).pathname;
    if (path.endsWith("/place")) return route.fulfill(noPlaces);
    if (!path.startsWith("/chat/")) return route.fallback();
    if (path === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "Local", challenge: false }));
    if (path === "/chat/threads") {
      if (req.method() === "POST") {
        const id = "chat-" + threads.size;
        threads.set(id, []);
        return route.fulfill(json({ id }));
      }
      return route.fulfill(json({ threads: [...threads].flatMap(([id, turns]) => turns.length ? [{ id, title: turns[0]!.question }] : []).reverse() }));
    }
    const id = path.split("/")[3]!;
    const turns = threads.get(id);
    if (turns && path.endsWith("/turns")) {
      const body = req.postDataJSON();
      const turnId = "turn-" + sent.length;
      turns.push({ turnId, question: body.question, parentTurnId: body.parentTurnId, answer: answers[sent.length]! });
      sent.push(body);
      return route.fulfill(json({ turnId }));
    }
    if (turns) return route.fulfill(json({ id, turns: turns.map(t => ({ ...t, model: "Local", state: "completed", citations: [], seq: 2, depth: "auto" })), proposals: [] }));
    if (path.endsWith("/events")) {
      const t = [...threads.values()].flat().find(t => t.turnId === id)!;
      const frames = [{ seq: 1, kind: "delta", text: t.answer }, { seq: 2, kind: "finished", state: "completed", text: "" }];
      return route.fulfill({ contentType: "text/event-stream", body: frames.map(e => "data: " + JSON.stringify({ ...e, turnId: id }) + "\n\n").join("") });
    }
    return route.fulfill({ status: 404 });
  });

  await page.goto("/chat");
  const input = page.getByRole("textbox", { name: "Message" });
  const feed = page.getByRole("region", { name: "Messages" });
  const rail = page.getByRole("navigation", { name: "Conversations" });
  async function ask(question: string, index: number) {
    await input.fill(question);
    await input.press("Enter");
    await expect(feed.getByText(answers[index]!)).toBeVisible();
    await expect(feed.getByText("Start side chat").last()).toBeEnabled();
  }
  await ask("Plan the inspection", 0);
  await input.fill("Keep this draft");
  await page.getByRole("button", { name: "+ New chat" }).first().click();
  await ask("Organize release notes", 1);
  await rail.getByRole("button", { name: /^Plan the inspection/ }).click();
  await expect(input).toHaveValue("Keep this draft");
  await feed.getByText("Start side chat").click();
  await expect(input).toHaveValue("");
  expect(threads.size).toBe(2);
  await ask("What should I bring to a walkdown?", 2);
  await ask("What goes on the checklist?", 3);
  expect(sent.map(s => s.parentTurnId)).toEqual([null, null, null, "turn-2"]);
  expect(JSON.stringify(sent.slice(2))).not.toMatch(/Plan the inspection|Keep this draft|chat-0|turn-0|Organize release/);
  await expect(rail.locator(".thread-child")).toContainText("walkdown");
  await expect(rail).toContainText("North Station");
  await page.mouse.move(0, 0);
  await page.screenshot({ path: test.info().outputPath("threads.png") });
  const scan = await new AxeBuilder({ page }).include(".chat-rail").include(".chat-page").analyze();
  expect(scan.violations.filter(v => ["critical", "serious"].includes(v.impact ?? "")).flatMap(v => v.nodes.map(n => [v.id, n.target, n.failureSummary]))).toEqual([]);
  await page.getByRole("button", { name: /← Plan the inspection/ }).click();
  await expect(input).toHaveValue("Keep this draft");
  await rail.locator(".thread-child .chat-row").click();
  await page.reload();
  await expect(feed.getByText(answers[3]!)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: test.info().outputPath("phone.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "Show request" }).click();
  await expect(feed.locator("article")).toBeFocused();
  await page.getByRole("button", { name: "History" }).click();
  await expect(page.locator(".thread-child .chat-row")).toBeVisible();
  // Finish the panel entrance before measuring text contrast.
  await page.screenshot({ path: test.info().outputPath("history.png"), animations: "disabled" });
  const mobile = await new AxeBuilder({ page }).include(".chat-panel").analyze();
  expect(mobile.violations.filter(v => ["critical", "serious"].includes(v.impact ?? "")).flatMap(v => v.nodes.map(n => [v.id, n.target, n.failureSummary]))).toEqual([]);
  await page.locator(".thread-child .chat-row").click();
  await expect(feed.getByText(answers[3]!)).toBeVisible();
  await page.evaluate(() => localStorage.setItem("cr.active-project:reader", "south"));
  await page.reload();
  await expect(page.getByText("Chat unavailable in this workspace")).toBeVisible();
  await expect(page.getByText(answers[3]!)).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem("cr.active-project:reader", "north"));
  threads.delete("chat-0");
  await page.reload();
  await expect(page.getByText(/Original chat not listed here/)).toBeVisible();
  await expect(feed.getByText(answers[3]!)).toBeVisible();
  expect(sent).toHaveLength(4);
});

test("a delayed side chat stays in the background while the original scroll position and draft survive", async ({ page }) => {
  await mockApi(page);
  const create = Promise.withResolvers<void>();
  const complete = Promise.withResolvers<void>();
  const turns = Array.from({ length: 12 }, (_, i) => ({
    turnId: "t" + i, parentTurnId: i ? "t" + (i - 1) : null, question: "Review item " + i,
    model: "Local", answer: "Review notes", state: "completed", citations: [], seq: 2, depth: "auto",
  }));
  let started = false;
  let done = false;
  const writes: string[] = [];
  await page.route("**/chat/**", async route => {
    const req = route.request();
    if (req.resourceType() === "document") {
      const response = await route.fetch();
      return route.fulfill({ response, body: (await response.text()).replace("<head>", '<head><meta name="controlrod-chat" content="enabled">') });
    }
    const path = new URL(req.url()).pathname;
    if (path.endsWith("/place")) return route.fulfill(noPlaces);
    if (req.method() !== "GET") writes.push(path);
    if (path === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "Local", challenge: false }));
    if (path === "/chat/threads" && req.method() === "POST") {
      await create.promise;
      return route.fulfill(json({ id: "child" }));
    }
    if (path === "/chat/threads") return route.fulfill(json({ threads: [
      { id: "parent", title: "Review items" }, ...(started ? [{ id: "child", title: "Side question" }] : []),
    ] }));
    if (path === "/chat/threads/parent") return route.fulfill(json({ id: "parent", turns, proposals: [] }));
    if (path === "/chat/threads/child/turns") {
      started = true;
      return route.fulfill(json({ turnId: "child-turn" }));
    }
    if (path === "/chat/threads/child") return route.fulfill(json({ id: "child", proposals: [], turns: [{
      ...turns[0], question: "Side question", turnId: "child-turn", state: done ? "completed" : "running", answer: done ? "Side result" : "",
    }] }));
    if (path.endsWith("/events")) {
      await complete.promise;
      done = true;
      return route.fulfill({ contentType: "text/event-stream", body: 'data: {"turnId":"child-turn","seq":1,"kind":"finished","state":"completed","text":""}\n\n' });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto("/chat/parent");
  const feed = page.getByRole("region", { name: "Messages" });
  const input = page.getByRole("textbox", { name: "Message" });
  await expect(feed.locator("article")).toHaveCount(turns.length);
  await input.fill("Parent draft");
  const action = feed.getByText("Start side chat").nth(4);
  await action.evaluate(el => el.scrollIntoView({ block: "center" }));
  const top = await feed.evaluate(el => el.scrollTop);
  expect(top).toBeGreaterThan(0);
  await action.click();
  await expect(input).toHaveValue("");
  await input.fill("Side question");
  await input.press("Enter");
  await page.getByRole("button", { name: /← Review items/ }).click();
  await expect(input).toHaveValue("Parent draft");
  await expect.poll(() => feed.evaluate(el => el.scrollTop)).toBe(top);
  await expect(page.getByRole("button", { name: "Stop other chat" })).toBeVisible();
  create.resolve();
  const row = page.locator(".thread-child .chat-row");
  await expect(row).toContainText("Answering");
  await expect(page).toHaveURL(/chat\/parent$/);
  await expect(feed).not.toContainText("Side question");
  complete.resolve();
  await expect(row).not.toContainText("Answering");
  await row.click();
  await expect(feed).toContainText("Side result");
  await page.getByRole("button", { name: "Show request" }).click();
  await expect(feed.getByRole("article", { name: "Review item 4", exact: true })).toBeFocused();
  await feed.evaluate(el => { el.scrollTop = 100; });
  await expect.poll(() => feed.evaluate(el => el.scrollTop)).toBe(100);
  await row.click();
  await page.goBack();
  await expect(input).toHaveValue("Parent draft");
  await expect.poll(() => feed.evaluate(el => el.scrollTop)).toBe(100);
  expect(writes).toEqual(["/chat/threads", "/chat/threads/child/turns"]);
});

test("before sending, the side chat explains context, links and drafts above the phone keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.addInitScript(() => {
    const view = Object.assign(new EventTarget(), { height: 844, width: 320, offsetTop: 0, offsetLeft: 0, scale: 1 });
    Object.defineProperty(window, "visualViewport", { value: view, configurable: true });
  });
  await mockApi(page);
  const writes: string[] = [];
  await page.route(/\/chat(?:\/.*)?$/, async route => {
    const req = route.request();
    if (req.resourceType() === "document") {
      const response = await route.fetch();
      return route.fulfill({ response, body: (await response.text()).replace("<head>", '<head><meta name="controlrod-chat" content="enabled">') });
    }
    const path = new URL(req.url()).pathname;
    if (path.endsWith("/place")) return route.fulfill(noPlaces);
    if (req.method() !== "GET") writes.push(path);
    if (path === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "Local", challenge: false }));
    if (path === "/chat/threads") return route.fulfill(json({ threads: [{ id: "parent", title: "Inspection plan" }] }));
    if (path === "/chat/threads/parent") return route.fulfill(json({ id: "parent", proposals: [], turns: [{
      turnId: "original", parentTurnId: null, question: "Inspection plan", answer: "Check the records.",
      model: "Local", state: "completed", citations: [], seq: 2, depth: "auto",
    }] }));
    return route.fulfill({ status: 404 });
  });

  await page.goto("/chat/parent");
  const input = page.getByRole("textbox", { name: "Message" });
  await expect(input).not.toHaveAttribute("aria-describedby");
  await page.getByRole("button", { name: "Start side chat" }).press("Enter");
  await expect(input).toBeFocused();
  const note = page.locator("#side-chat-context");
  await expect(note).toBeInViewport({ ratio: 1 });
  await expect(input).toHaveAccessibleDescription(/won’t see the original messages or files.*saves a link back after you send.*Drafts stay when you switch chats.*Reloading clears them/);
  await input.fill("Separate question");
  await page.evaluate(() => {
    Object.assign(window.visualViewport!, { height: 480, offsetTop: 60 });
    window.visualViewport!.dispatchEvent(new Event("resize"));
  });
  await expect(page.locator(".shell")).toHaveAttribute("data-keyboard", "");
  await expect(page.getByRole("button", { name: "Send ↑" })).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath("keyboard.png"), animations: "disabled", clip: { x: 0, y: 60, width: 320, height: 480 } });
  await expect(note).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Show request" })).toBeInViewport({ ratio: 1 });
  const compose = (await page.locator(".chat-compose").boundingBox())!;
  expect(compose.y + compose.height).toBeLessThanOrEqual(540);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole("button", { name: /← Inspection plan/ }).click();
  await expect(input).toHaveValue("");
  await page.getByRole("button", { name: "Resume side draft" }).click();
  await expect(input).toHaveValue("Separate question");
  await page.reload();
  await expect(note).toBeVisible();
  await expect(input).toHaveValue("");
  expect(writes).toEqual([]);
});
