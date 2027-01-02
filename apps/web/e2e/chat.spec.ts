import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { json, mockApi, noPlaces } from "./mock-api.js";

async function mockChatApp(page: Page) {
  await mockApi(page);
  await page.route("**/chat/threads", route => route.fulfill(json({ threads: [] })));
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
    if (path.endsWith("/place")) return route.fulfill(noPlaces);
    if (req.method() !== "GET") writes.push(path);
    if (path === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "test-model", challenge: false }));
    if (path === "/chat/threads") return route.fulfill(json({ id: "thread", threads: [] }));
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
  await input.fill("/sources");
  await input.press("Enter");
  await page.getByLabel("Paste text").fill(citation.quote);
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
  await expect(page).toHaveURL(/\/chat$/);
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

test("an answer becomes a private brief, saved as a text file", async ({ page }) => {
  await mockChatApp(page);
  const saved = { turnId: "solo", parentTurnId: null, question: "What is a candidate?", model: "ChatGPT",
    depth: "quick", seq: 2, answer: "Recorded answer", state: "completed", citations: [] };
  const writes: string[] = [];
  await page.route("**/chat/**", async route => {
    const req = route.request();
    if (req.resourceType() === "document") return route.fallback();
    const path = new URL(req.url()).pathname;
    if (req.method() !== "GET") writes.push(path);
    if (path === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "m", challenge: false }));
    if (path === "/chat/threads") return route.fulfill(json({ threads: [] }));
    if (path === "/chat/threads/thread") return route.fulfill(json({ id: "thread", turns: [saved], proposals: [] }));
    throw new Error("Unexpected Chat request " + path);
  });
  await page.goto("/chat/thread");
  await page.getByRole("button", { name: "Write a brief" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Resolve the question");
  await page.getByLabel("Brief", { exact: true }).last().fill("Ask for the missing evidence.");
  await page.getByRole("button", { name: "Preview brief" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download text" }).click()]);
  expect(download.suggestedFilename()).toBe("control-rod-brief.txt");
  const contents = (await import("node:fs")).readFileSync(await download.path(), "utf8");
  expect(contents).toEqual("Resolve the question\n\nAsk for the missing evidence.");
  expect(writes).toEqual([]);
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
      if (path === "/chat/threads") return route.fulfill(json({ threads: [] }));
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
    await expect(button("Reconnect")).toBeVisible();
    if (end === "snapshot failure") {
      // A refresh that fails leaves the saved conversation on screen, with Stop in reach.
      await expect(page.getByText("Find the reference").last()).toBeVisible();
      await expect(button("Stop")).toBeEnabled();
    }
    expect(reads).toBe(3);
    await expect.poll(() => snapshots).toBeGreaterThan(1);
    const before = snapshots;
    if (end === "reopen") {
      await page.getByRole("link", { name: "Code", exact: true }).click();
      await expect(page).toHaveURL(/\/$/);
      state = "completed";
      await page.getByRole("link", { name: "Chat", exact: true }).click();
      await expect(page.getByText("No matching passages")).toBeVisible();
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

test("without a model Chat opens directly to setup and keeps Code available", async ({ page }) => {
  await mockChatApp(page);
  let model = "";
  await page.route("**/chat/capabilities", route => route.fulfill(json({ enabled: true, model, challenge: false })));
  await page.goto("/?launch=1");
  await expect(page).toHaveURL(/\/chat$/);
  await expect(page.getByRole("link", { name: "Code", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Set up assistants" }).click();
  model = "found-model";
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByRole("button", { name: /Assistant · found-model/ })).toBeVisible();
});

test("copy an answer, and delete a conversation in two presses", async ({ page, context, browserName }) => {
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await mockChatApp(page);
  const answer = "Read the [guide](https://example.com/guide).";
  const turn = { turnId: "first", parentTurnId: null, question: "Where?", answer, model: "m", depth: "quick", reason: "", seq: 2, citations: [], state: "completed" };
  const deleted: string[] = [];
  await page.route("**/chat/**", route => {
    const req = route.request();
    if (req.resourceType() === "document") return route.fallback();
    const path = new URL(req.url()).pathname;
    if (path === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "m", challenge: false }));
    if (path === "/chat/threads") return route.fulfill(json({ threads: deleted.length ? [] : [{ id: "thread", title: "Where?" }] }));
    if (path === "/chat/threads/thread" && req.method() === "DELETE") { deleted.push(path); return route.fulfill(json({ deleted: true })); }
    if (path === "/chat/threads/thread") return route.fulfill(json({ id: "thread", turns: [turn], proposals: [] }));
    throw new Error("Unexpected Chat request " + path);
  });
  await page.goto("/chat/thread");
  await expect(page.getByRole("link", { name: "guide" })).toBeVisible();
  if (browserName === "chromium") {
    await page.getByRole("button", { name: "Copy", exact: true }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(answer);
  }
  await page.getByRole("textbox", { name: "Message" }).fill("/history");
  await page.keyboard.press("Enter");
  await page.locator(".chat-panel").getByRole("button", { name: "Delete Where?" }).click();
  expect(deleted).toEqual([]);
  const scan = await new AxeBuilder({ page }).include(".chat-panel").analyze();
  expect(scan.violations.filter(v => v.impact === "critical" || v.impact === "serious")).toEqual([]);
  await page.screenshot({ path: test.info().outputPath("history-delete.png") });
  await page.getByRole("button", { name: "Delete for good" }).click();
  await expect(page).toHaveURL(/\/chat$/);
  expect(deleted).toEqual(["/chat/threads/thread"]);
});

test("voice needs a tap, keeps slash commands in the draft and reads a new answer once", async ({ page }) => {
  await mockChatApp(page);
  const spoken: string[] = [];
  const sent: string[] = [];
  await page.exposeFunction("recordSpeech", (text: string) => spoken.push(text));
  await page.addInitScript(() => {
    const synth = Object.assign(new EventTarget(), {
      getVoices: () => [
        { name: "Remote", voiceURI: "remote", lang: "en-US", localService: false },
        { name: "Narrator", voiceURI: "device", lang: "en-US", localService: true },
      ],
      speak: (u: SpeechSynthesisUtterance) => {
        void (window as unknown as { recordSpeech: (s: string) => void }).recordSpeech(u.voice?.voiceURI + " " + u.text);
      },
      cancel: () => {},
    });
    Object.defineProperty(window, "speechSynthesis", { value: synth });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: class { constructor(public text: string) {} } });
    Object.defineProperty(window, "SpeechRecognition", { value: class {
      onresult?: (e: unknown) => void;
      start() { this.onresult?.({ results: [{ isFinal: true, 0: { transcript: "/code" } }] }); }
      abort() {}
    } });
  });
  let done = false;
  const t = { turnId: "spoken", question: "/code", answer: "Ready.", seq: 2, state: "completed", citations: [], model: "test", parentTurnId: null, depth: "quick" };
  await page.route("**/chat/**", route => {
    const req = route.request();
    if (req.resourceType() === "document") return route.fallback();
    const path = new URL(req.url()).pathname;
    if (path.endsWith("/place")) return route.fulfill(noPlaces);
    if (path === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "test", challenge: false }));
    if (path === "/chat/threads") return route.fulfill(json({ id: "v", threads: [] }));
    if (path === "/chat/threads/v") return route.fulfill(json({ id: "v", turns: done ? [t] : [], proposals: [] }));
    if (path === "/chat/threads/v/turns") {
      sent.push(req.postDataJSON().question);
      return route.fulfill(json({ turnId: "spoken" }));
    }
    if (path === "/chat/turns/spoken/events") {
      done = true;
      return route.fulfill({ contentType: "text/event-stream", body: [
        { seq: 1, kind: "delta", text: t.answer }, { seq: 2, kind: "finished", state: "completed", text: "" },
      ].map(e => "data: " + JSON.stringify({ ...e, turnId: "spoken" }) + "\n\n").join("") });
    }
    throw new Error(path);
  });
  await page.goto("/chat");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Voice").click();
  await expect(page.getByRole("option", { name: "Remote" })).toHaveCount(0);
  await expect(page.getByRole("option", { name: "Narrator" })).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath("voice-desktop.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: test.info().outputPath("voice-phone.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await button("Dictate").click();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue("/code");
  expect(sent).toEqual([]);
  expect(spoken).toEqual([]);
  await page.getByLabel("Read new replies aloud in this chat").check();
  await button("Send ↑").click();
  await expect(page).toHaveURL(/\/chat\/v$/);
  await expect.poll(() => spoken).toEqual(["device Ready."]);
  expect(sent).toEqual(["/code"]);
  await button("Stop audio").click();
  await page.reload();
  await expect(button("Listen")).toBeVisible();
  expect(spoken).toEqual(["device Ready."]);
  await button("Listen").click();
  await expect.poll(() => spoken.length).toBe(2);
  await page.getByRole("link", { name: "Code", exact: true }).click();
  await expect(button("Stop audio")).toHaveCount(0);
});

test("leaving for Code before thread creation cancels automatic speech", async ({ page }) => {
  await mockChatApp(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, "speechSynthesis", { value: Object.assign(new EventTarget(), {
      getVoices: () => [{ name: "Local", voiceURI: "device", lang: "en-US", localService: true }],
      speak: () => { document.documentElement.dataset.spoken = "yes"; }, cancel: () => {},
    }) });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: class { constructor(public text: string) {} } });
  });
  let create!: () => void, finish!: () => void;
  const creating = new Promise<void>(resolve => { create = resolve; });
  const answering = new Promise<void>(resolve => { finish = resolve; });
  const turn = { turnId: "slow", question: "Private question", answer: "", seq: 0, state: "running", citations: [], model: "local", parentTurnId: null, depth: "quick" };
  await page.route("**/chat/**", async route => {
    const req = route.request();
    if (req.resourceType() === "document") return route.fallback();
    const path = new URL(req.url()).pathname;
    if (path === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "local", challenge: false }));
    if (path === "/chat/threads" && req.method() === "POST") {
      await creating;
      return route.fulfill(json({ id: "waiting" }));
    }
    if (path === "/chat/threads/waiting") return route.fulfill(json({ id: "waiting", turns: [turn], proposals: [] }));
    if (path === "/chat/threads/waiting/turns") return route.fulfill(json({ turnId: "slow" }));
    if (path === "/chat/turns/slow/events") {
      await answering;
      Object.assign(turn, { seq: 2, state: "completed", answer: "Private answer" });
      return route.fulfill({ contentType: "text/event-stream", body: [
        { seq: 1, kind: "delta", text: turn.answer }, { seq: 2, kind: "finished", state: "completed", text: "" },
      ].map(e => "data: " + JSON.stringify({ ...e, turnId: "slow" }) + "\n\n").join("") });
    }
    return route.fallback();
  });
  await page.goto("/chat");
  await page.getByRole("button", { name: "Voice", exact: true }).click();
  await page.getByLabel("Read new replies aloud in this chat").check();
  await page.getByLabel("Message", { exact: true }).fill(turn.question);
  const pending = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/chat/threads"));
  await page.getByRole("button", { name: "Send ↑" }).click();
  await pending;
  await page.getByRole("link", { name: "Code", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Places" })).toBeVisible();
  create();
  const back = page.getByRole("link", { name: "Chat", exact: true });
  await expect(back).toHaveAttribute("href", "/chat/waiting");
  await back.click();
  await expect(page.getByText(turn.question, { exact: true }).last()).toBeVisible();
  finish();
  await expect(page.getByRole("button", { name: "Listen", exact: true })).toBeVisible();
  await expect(page.getByLabel("Read new replies aloud in this chat")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.dataset.spoken)).toBeUndefined();
});
