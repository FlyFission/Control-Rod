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
    if (path === "/chat/threads/thread") return route.fulfill(json({ id: "thread", turns: done ? [turn] : [], proposals: [] }));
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
    if (path === "/chat/threads/thread") {
      const saved = { turnId: "solo", parentTurnId: null, question: "What is a candidate?", model: "local-second",
        depth: "quick", seq: 2, answer: "Recorded answer", state: "completed", citations: [] };
      return route.fulfill(json({ id: "thread", turns: requests.length ? [saved] : [], proposals: [] }));
    }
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

for (const end of ["reopen", "stop", "snapshot failure"] as const) {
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
        if (end === "snapshot failure" && reads === 3 && state === "running")
          return route.fulfill({ ...json({ message: "Snapshot unavailable" }), status: 503 });
        const turn = { turnId: "one", parentTurnId: null, question: "Find the reference", depth: "grounded", model: "local-main",
          seq: 1, state, citations: [], answer: state === "completed" ? "No matching passages" : "" };
        return route.fulfill(json({ id: "t", turns: [turn], proposals: [] }));
      }
      if (path === "/chat/turns/one/events") {
        reads++;
        return route.fulfill({ contentType: "text/event-stream", body: "" });
      }
      if (path === "/chat/turns/one/cancel" && end !== "reopen") {
        state = "cancelled";
        return route.fulfill(json({ state }));
      }
      throw new Error("Unexpected Chat request " + path);
    });
    await page.goto("/chat/t");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const input = page.getByRole("textbox", { name: "Message" });
    if (end === "snapshot failure") {
      await expect(page.getByText("Conversation unavailable")).toBeVisible();
      await expect(page.getByText("Find the reference")).toHaveCount(0);
      await expect(button("Stop")).toBeEnabled();
    } else await expect(button("Reconnect")).toBeVisible();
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

test("compare saved opinions by keyboard and inspect frozen passages without sending", async ({ page }) => {
  await mockChatApp(page);
  const passage = {
    sourceId: "file", title: "Shift log", revision: "r1", authority: "Operator", date: null,
    historical: false, digest: "a".repeat(64), excerptDigest: "b".repeat(64), quote: "Valve closed.",
  };
  const citations = [1, 2, 3].map(n => ({ ...passage, id: String(n), locator: "L" + n }));
  const original = {
    turnId: "base", parentTurnId: null, question: "Which valve changed?", answer: "**West** [1]", model: "first",
    state: "completed", depth: "grounded", reason: "Selected text", seq: 5, citations,
  };
  const other = { ...original, turnId: "other", challengeOf: "base", model: "second", answer: "East [2] [0] [01] [90]" };
  const requests: string[] = [];
  await page.route("**/chat/capabilities", route => route.fulfill(json({ enabled: true, model: "first", challenge: true, challenger: "second" })));
  await page.route("**/chat/threads/review", route => route.fulfill(json({ id: "review", turns: [original, other], proposals: [] })));
  await page.goto("/chat/review");
  const compare = page.getByRole("button", { name: "Compare answers" });
  await expect(compare).toBeVisible();
  page.on("request", req => {
    if (req.method() !== "GET" || new URL(req.url()).pathname.startsWith("/chat/")) requests.push(req.url());
  });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await compare.focus();
    await page.keyboard.press("Enter");
    const panel = page.locator(".chat-panel");
    await expect(panel).toBeFocused();
    await expect(panel.getByText(original.answer)).toBeVisible();
    await expect(panel.getByText(other.answer)).toBeVisible();
    await expect(panel.getByText("Original only")).toBeVisible();
    await expect(panel.getByText("Second opinion only")).toBeVisible();
    await expect(panel.getByText("Uncited")).toBeVisible();
    await expect(panel.getByText(/Out of range.*\[0\] \[01\] \[90\]/)).toBeVisible();
    await expect(panel.getByText(/Same local runtime/)).toBeVisible();
    await page.screenshot({ animations: "disabled", path: test.info().outputPath("compare-" + width + ".png") });
    const first = panel.locator("summary").first();
    // Reach the disclosure using the same keys as the user, including the narrow modal.
    for (let step = 0; step < 5 && !(await first.evaluate(el => document.activeElement === el)); step++)
      await page.keyboard.press("Tab");
    await expect(first).toBeFocused();
    await page.keyboard.press("Space");
    await expect(panel.locator("mark:visible")).toHaveText(passage.quote);
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    if (width === 390) {
      const summary = panel.locator("summary");
      for (let i = 1; i < await summary.count(); i++) await page.keyboard.press("Tab");
      await expect(summary.last()).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(panel.getByRole("button", { name: "Close", exact: true })).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(summary.last()).toBeFocused();
    }
    const scan = await new AxeBuilder({ page }).include(".chat-panel").analyze();
    expect(scan.violations.filter(v => v.impact === "critical" || v.impact === "serious")).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(compare).toBeFocused();
  }
  expect(requests).toEqual([]);
});

test("subscription Council requires per-send review on a phone and desktop", async ({ page }) => {
  await mockChatApp(page);
  const providers = ["codex", "claude", "opencode-go/sample"];
  const writes: unknown[] = [];
  await page.route("**/chat/**", async route => {
    const req = route.request();
    if (req.resourceType() === "document") return route.fallback();
    const path = new URL(req.url()).pathname;
    if (path === "/chat/capabilities") return route.fulfill(json({
      enabled: true, providers, cost: "subscription", model: "codex", challenge: true, challenger: "claude",
    }));
    if (path === "/chat/threads/t") return route.fulfill(json({ id: "t", turns: [], proposals: [] }));
    if (path === "/chat/threads/t/turns") {
      writes.push(req.postDataJSON());
      return route.fulfill({ ...json({ message: "Test refusal", code: "conflict" }), status: 409 });
    }
    throw new Error("Unexpected Chat request " + path);
  });
  await page.goto("/chat/t");
  const input = page.getByRole("textbox", { name: "Message" });
  const button = (name: RegExp) => page.getByRole("button", { name });
  await button(/^Depth · Auto/).press("End");
  await expect(button(/^Council/)).toBeFocused();
  await page.keyboard.press("Enter");
  await button(/^Provider · Subscription/).press("Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(button(/^opencode-go/)).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press("Escape");
  await expect(button(/^Provider · Subscription · ChatGPT plan \(codex\), claude, opencode-go/)).toBeFocused();
  await input.fill("What distinguishes public sample A from sample B?");
  const confirm = button(/^Confirm and send to ChatGPT plan \(codex\), claude, opencode-go/);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await input.press("Enter");
    const panel = page.locator(".chat-panel");
    await expect(panel).toBeFocused();
    await expect(confirm).toBeVisible();
    await expect(panel.getByText(/public or sample data/)).toBeVisible();
    await page.screenshot({ animations: "disabled", path: test.info().outputPath("subscription-" + width + ".png") });
    const scan = await new AxeBuilder({ page }).include(".chat-panel").analyze();
    expect(scan.violations.filter(v => v.impact === "critical" || v.impact === "serious")).toEqual([]);
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(writes).toHaveLength(0);
    if (width === 1440) {
      await page.keyboard.press("Escape");
      await expect(input).toBeFocused();
    } else {
      for (let step = 0; step < 5 && !(await confirm.evaluate(el => document.activeElement === el)); step++)
        await page.keyboard.press("Tab");
      await expect(confirm).toBeFocused();
      await page.keyboard.press("Enter");
    }
  }
  await button(/^Retry$/).click();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ depth: "council", destinations: ["codex", "claude", "opencode-go/sample"], parentTurnId: null });
  expect(writes[0]).not.toHaveProperty("seat");
  await input.press("Enter");
  await expect(confirm).toBeVisible();
  expect(writes).toHaveLength(1);
});
